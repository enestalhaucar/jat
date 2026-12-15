import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseSkip, readRawProfileFiles, runPreflight } from "@/cli/commands/preflight";
import { PREFLIGHT_KV_KEY, type PreflightIssue, type PreflightReport } from "@/core/profile/preflight";
import { kvGet } from "@/io/db/repo";
import { type TempDb, openTempDb } from "@/io/db/repo/test-db";
import { runJat as jat, type TempProfiles, useTempProfiles } from "@/io/profile/testing";

/**
 * Every test uses a temp DB (JAT_DB) and a temp profiles dir (JAT_PROFILES_DIR) holding a copy of
 * profiles/example and of the filled fixture. CLI runs inherit both through process.env.
 */

const FILLED_FIXTURE = path.resolve("src/core/profile/__fixtures__/filled");
const NOW = new Date("2026-12-14T08:30:00.000Z");

let tmp: TempProfiles;
let tdb: TempDb;
beforeEach(() => {
  tdb = openTempDb();
  tmp = useTempProfiles(["example"]);
  cpSync(FILLED_FIXTURE, tmp.dir("filled"), { recursive: true });
});
afterEach(() => {
  tmp.cleanup();
  tdb.cleanup();
});

const keys = (issues: PreflightIssue[]) => issues.map((i) => `${i.code} ${i.path}`);

const EXAMPLE_PROBLEMS = [
  "PLACEHOLDER name",
  "PLACEHOLDER email",
  "PLACEHOLDER phone",
  "PLACEHOLDER current_employer",
  "ZERO_SALARY salary.TRY.net",
  "ZERO_SALARY salary.TRY.gross",
  "ZERO_SALARY salary.USD.net",
  "ZERO_SALARY salary.USD.gross",
  "ZERO_SALARY salary.EUR.net",
  "ZERO_SALARY salary.EUR.gross",
];

// The registered "cv" (LaTeX) and "mail" (IMAP login) checks are skipped here; they are tested in
// src/io/cv/preflight.test.ts and src/cli/commands/mail.test.ts.
describe("runPreflight (in process)", () => {
  it("example fails with the full list and caches the report in kv", async () => {
    const report = await runPreflight("example", { now: NOW, db: tdb.db, skip: ["cv", "mail"] });
    expect(report.ok).toBe(false);
    expect(keys(report.problems)).toEqual(EXAMPLE_PROBLEMS);
    expect(report).toMatchObject({ profile: "example", checked_at: NOW.toISOString(), checks: ["fields"], skipped: ["cv", "mail"] });

    const cached = kvGet<PreflightReport>(tdb.db, "example", PREFLIGHT_KV_KEY);
    expect(cached?.value).toEqual(report);
    expect(cached?.updatedAt).toBe(NOW.toISOString());
  });

  it("filled fixture passes; kv is per profile and overwritten by the next run", async () => {
    await runPreflight("example", { now: NOW, db: tdb.db, skip: ["cv", "mail"] });
    expect((await runPreflight("filled", { now: NOW, db: tdb.db, skip: ["cv", "mail"] })).ok).toBe(true);
    expect(kvGet<PreflightReport>(tdb.db, "filled", PREFLIGHT_KV_KEY)?.value.ok).toBe(true);
    expect(kvGet<PreflightReport>(tdb.db, "example", PREFLIGHT_KV_KEY)?.value.ok).toBe(false);

    const later = new Date(NOW.getTime() + 60_000);
    const file = path.join(tmp.dir("filled"), "profile.yaml");
    writeFileSync(file, readFileSync(file, "utf8").replace(/^name: .*$/m, "name:"));
    const report = await runPreflight("filled", { now: later, db: tdb.db, skip: ["cv", "mail"] });
    expect(keys(report.problems)).toEqual(["MISSING name"]);
    expect(kvGet<PreflightReport>(tdb.db, "filled", PREFLIGHT_KV_KEY)).toMatchObject({
      value: { ok: false, checked_at: later.toISOString() },
      updatedAt: later.toISOString(),
    });
  });

  it("runs the given checks, records skipped ones", async () => {
    const problem: PreflightIssue = { code: "MAIL_LOGIN_FAILED", file: ".env", path: "", message_tr: "Giriş başarısız." };
    const checks = new Map([
      ["cv", () => ({ problems: [] })],
      ["mail", () => ({ problems: [problem] })],
    ]);
    const report = await runPreflight("filled", { now: NOW, db: tdb.db, checks });
    expect(report).toMatchObject({ ok: false, problems: [problem], checks: ["fields", "cv", "mail"] });
    const skipped = await runPreflight("filled", { now: NOW, db: tdb.db, checks, skip: ["mail"] });
    expect(skipped).toMatchObject({ ok: true, checks: ["fields", "cv"], skipped: ["mail"] });
  });

  it("reads a missing file and a YAML error as problems, not exceptions", async () => {
    rmSync(path.join(tmp.dir("filled"), "answers.yaml"));
    writeFileSync(path.join(tmp.dir("filled"), "blacklist.yaml"), "companies: [unclosed\n");
    const raw = readRawProfileFiles("filled");
    expect(raw.answers.status).toBe("missing");
    expect(raw.blacklist.status).toBe("yaml_error");
    const report = await runPreflight("filled", { now: NOW, db: tdb.db, skip: ["cv", "mail"] });
    expect(keys(report.problems)).toEqual(["FILE_MISSING ", "YAML_ERROR "]);
  });

  it("parseSkip splits, trims, dedupes and refuses to skip the field checks", () => {
    expect(parseSkip(undefined)).toEqual([]);
    expect(parseSkip(" cv, mail ,cv,")).toEqual(["cv", "mail"]);
    expect(() => parseSkip("cv,fields")).toThrow(/cannot be skipped/);
  });
});

describe("jat preflight (CLI)", () => {
  it("example exits 2 and lists every problem at once", () => {
    const r = jat(["preflight", "example", "--skip", "cv,mail"], tmp.profilesDir);
    expect(r.status).toBe(2);
    expect(r.json).toMatchObject({ ok: false, profile: "example", code: "PREFLIGHT_FAILED" });
    expect(keys(r.json.problems as PreflightIssue[])).toEqual(EXAMPLE_PROBLEMS);
    expect(keys(r.json.warnings as PreflightIssue[])).toEqual(["PLACEHOLDER linkedin", "PLACEHOLDER github"]);
    expect(typeof r.json.checked_at).toBe("string");
    expect(kvGet<PreflightReport>(tdb.db, "example", PREFLIGHT_KV_KEY)?.value.problems).toHaveLength(10);
  });

  it("filled fixture exits 0 with --skip; kv is written", () => {
    const r = jat(["preflight", "filled", "--skip", "cv,mail"], tmp.profilesDir);
    expect(r.status).toBe(0);
    expect(r.json).toMatchObject({ ok: true, profile: "filled", problems: [], warnings: [] });
    expect(r.json).not.toHaveProperty("error");
    expect(kvGet<PreflightReport>(tdb.db, "filled", PREFLIGHT_KV_KEY)?.value.ok).toBe(true);
  });

  it("an unknown profile or skipping fields exits 2 and writes nothing", () => {
    const missing = jat(["preflight", "nobody"], tmp.profilesDir);
    expect(missing.status).toBe(2);
    expect(missing.json).toMatchObject({ code: "PROFILE_NOT_FOUND" });
    const bad = jat(["preflight", "filled", "--skip", "fields"], tmp.profilesDir);
    expect(bad.status).toBe(2);
    expect(bad.json).toMatchObject({ code: "INVALID_SKIP" });
    expect(kvGet(tdb.db, "nobody", PREFLIGHT_KV_KEY)).toBeUndefined();
    expect(kvGet(tdb.db, "filled", PREFLIGHT_KV_KEY)).toBeUndefined();
  });
});
