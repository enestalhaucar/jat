import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { APPLICATION_STATUSES } from "@/core/status-values";
import { assertSeedAllowed, clearProfileData, seedProfile } from "@/cli/commands/dev-seed";
import { applicationsByStatus, listBlockedItems, listEmails, listStatusEvents } from "@/io/db/repo";
import { openTempDb, type TempDb } from "@/io/db/repo/test-db";

let t: TempDb;
beforeEach(() => {
  t = openTempDb();
});
afterEach(() => t.cleanup());

const NOW = new Date("2026-12-14T12:00:00.000Z");
const count = (table: string, profile = "example") =>
  Number(t.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE profile = ?`).get(profile)!.n);

describe("dev seed", () => {
  it("full inserts data in every application status, incl. dry and UNCERTAIN_SUBMIT", () => {
    seedProfile(t.db, "example", "full", NOW);
    const present = new Set(
      t.db
        .prepare("SELECT DISTINCT status FROM applications WHERE profile = 'example'")
        .all()
        .map((r) => r.status),
    );
    // every status except the in-flight ones that a finished seed does not leave behind
    const expected = APPLICATION_STATUSES.filter((s) => s !== "found" && s !== "applying");
    for (const s of expected) expect(present, s).toContain(s);

    const uncertain = applicationsByStatus(t.db, "example", ["blocked"]).filter((a) => a.statusReason === "UNCERTAIN_SUBMIT");
    expect(uncertain).toHaveLength(1);
    expect(applicationsByStatus(t.db, "example", ["dry"])[0]!.mode).toBe("dry");
    expect(applicationsByStatus(t.db, "example", ["queued"], { approved: true })).toHaveLength(1);
    expect(listBlockedItems(t.db, "example").length).toBeGreaterThanOrEqual(3);
    expect(count("runs")).toBe(3);
    expect(count("site_events")).toBeGreaterThan(0);
    expect(count("evaluations")).toBeGreaterThan(10);
    expect(listEmails(t.db, "example")).toHaveLength(8);
    expect(listEmails(t.db, "example", { processed: false })).toHaveLength(1);
    expect(count("kv")).toBe(1);
  });

  it("records status history through the state machine, with mail events linked", () => {
    seedProfile(t.db, "example", "full", NOW);
    const [interview] = applicationsByStatus(t.db, "example", ["interview"]);
    const events = listStatusEvents(t.db, "example", interview!.id);
    expect(events.map((e) => e.toStatus)).toEqual(["found", "scored", "applying", "applied", "interview"]);
    expect(events.at(-1)!.by).toBe("mail");
    expect(events.at(-1)!.emailId).not.toBeNull();
  });

  it("is repeatable and only touches the given profile", () => {
    seedProfile(t.db, "example", "full", NOW);
    const first = count("applications");
    seedProfile(t.db, "other", "full", NOW);
    seedProfile(t.db, "example", "full", NOW);
    expect(count("applications")).toBe(first);
    expect(count("applications", "other")).toBe(first);
  });

  it("empty clears everything of the profile and leaves other profiles alone", () => {
    seedProfile(t.db, "example", "full", NOW);
    seedProfile(t.db, "other", "full", NOW);
    const result = seedProfile(t.db, "example", "empty");
    expect(result.scenario).toBe("empty");
    for (const table of ["jobs", "evaluations", "applications", "status_events", "runs", "emails", "blocked_items", "site_events", "kv", "mail_sync"]) {
      expect(count(table), table).toBe(0);
    }
    expect(count("applications", "other")).toBeGreaterThan(0);
    expect(clearProfileData(t.db, "example").applications).toBe(0);
  });
});

describe("dev seed guard", () => {
  it("is allowed when JAT_DB is set", () => {
    expect(() => assertSeedAllowed()).not.toThrow();
  });

  describe("the default database holds real history", () => {
    let root: string;
    const saved = { ...process.env };
    beforeEach(() => {
      root = mkdtempSync(path.join(os.tmpdir(), "jat-seed-root-"));
      process.env.JAT_ROOT = root;
      delete process.env.JAT_DATA_DIR;
      delete process.env.JAT_DB;
    });
    afterEach(() => {
      for (const key of ["JAT_ROOT", "JAT_DATA_DIR", "JAT_DB"]) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
      rmSync(root, { recursive: true, force: true });
    });
    const refused = expect.objectContaining({ code: "SEED_REFUSED" });

    it("only the example profile may be seeded there", () => {
      expect(() => assertSeedAllowed("example")).not.toThrow();
      expect(() => assertSeedAllowed("enes")).toThrow(refused);
    });

    it("naming the default file in JAT_DB does not make it another database", () => {
      const data = path.join(root, "data");
      process.env.JAT_DB = path.join(data, "jat.db");
      expect(() => assertSeedAllowed("enes")).toThrow(refused);
      mkdirSync(data);
      writeFileSync(path.join(data, "jat.db"), "");
      symlinkSync(data, path.join(root, "alias"));
      process.env.JAT_DB = path.join(root, "alias", "jat.db");
      expect(() => assertSeedAllowed("enes")).toThrow(refused);
    });

    it("the same for the database of a JAT_DATA_DIR", () => {
      process.env.JAT_DATA_DIR = path.join(root, "elsewhere");
      process.env.JAT_DB = path.join(root, "elsewhere", "jat.db");
      expect(() => assertSeedAllowed("enes")).toThrow(refused);
    });

    it("any profile is fine in an explicit other database", () => {
      process.env.JAT_DB = path.join(root, "dev.db");
      expect(() => assertSeedAllowed("enes")).not.toThrow();
    });

    it("the CLI refuses before it touches the database", () => {
      const r = spawnSync(
        path.resolve("node_modules/.bin/tsx"),
        [path.resolve("src/cli/index.ts"), "dev", "seed", "--scenario", "empty", "--profile", "enes"],
        { encoding: "utf8", env: process.env, timeout: 60_000 },
      );
      expect(r.status).toBe(2);
      expect(JSON.parse(r.stdout.trim().split("\n").at(-1)!)).toMatchObject({ code: "SEED_REFUSED" });
      expect(existsSync(path.join(root, "data"))).toBe(false);
    });
  });

  it("never writes a preflight for a profile other than example", () => {
    seedProfile(t.db, "demo", "full", NOW);
    expect(count("applications", "demo")).toBeGreaterThan(0);
    expect(count("kv", "demo")).toBe(0);
  });

  it("the CLI refuses without JAT_DB when the data dir is not the default", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "jat-seed-guard-"));
    try {
      const env: NodeJS.ProcessEnv = { ...process.env, JAT_DB: "", JAT_DATA_DIR: dir }; // empty = unset
      const r = spawnSync(path.resolve("node_modules/.bin/tsx"), [path.resolve("src/cli/index.ts"), "dev", "seed", "--scenario", "empty"], {
        encoding: "utf8",
        env,
        timeout: 60_000,
      });
      expect(r.status).toBe(2);
      expect(JSON.parse(r.stdout.trim().split("\n").at(-1)!)).toMatchObject({ code: "SEED_REFUSED" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("the CLI seeds the JAT_DB file and prints a JSON summary", () => {
    const r = spawnSync(
      path.resolve("node_modules/.bin/tsx"),
      [path.resolve("src/cli/index.ts"), "dev", "seed", "--scenario", "full", "--profile", "demo"],
      { encoding: "utf8", env: { ...process.env, JAT_DB: t.file }, timeout: 60_000 },
    );
    expect(r.status).toBe(0);
    const out = JSON.parse(r.stdout.trim().split("\n").at(-1)!) as { scenario: string; seeded: { jobs: number } };
    expect(out.scenario).toBe("full");
    expect(out.seeded.jobs).toBeGreaterThan(10);
    expect(count("jobs", "demo")).toBe(out.seeded.jobs);
  });
});
