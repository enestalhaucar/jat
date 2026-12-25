import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runUpdate } from "@/cli/commands/update";
import { insertRun } from "@/io/db/repo";
import { openTempDb } from "@/io/db/repo/test-db";
import { applyUpdate } from "@/io/update/apply";
import { checkForUpdate, type FetchText } from "@/io/update/check";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "jat-update-"));
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

const pkg = (version: string) => JSON.stringify({ name: "jat", version });

describe("checkForUpdate", () => {
  const T0 = new Date("2026-12-25T09:00:00Z");
  const later = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);
  let asked: number;
  const github =
    (version: string): FetchText =>
    async (url) => {
      asked++;
      return url.endsWith("package.json") ? pkg(version) : `## ${version} (2027-01-01)\n- yeni\n## 0.2.0\n- eski\n`;
    };
  const offline: FetchText = async () => {
    asked++;
    throw new Error("offline");
  };

  beforeEach(() => {
    asked = 0;
    writeFileSync(path.join(dir, "package.json"), pkg("0.2.0"));
    vi.stubEnv("JAT_ROOT", dir);
    vi.stubEnv("JAT_DATA_DIR", path.join(dir, "data"));
    vi.stubEnv("JAT_NO_UPDATE_CHECK", "");
  });

  it("tells what is new, asks again only after 6 hours, and is quiet right after updating", async () => {
    const first = await checkForUpdate({ now: T0, fetcher: github("0.3.0") });
    expect(first).toEqual({ available: true, current: "0.2.0", latest: "0.3.0", releases: [{ version: "0.3.0", date: "2027-01-01", notes: ["yeni"] }], checked_at: T0.toISOString() });
    await checkForUpdate({ now: later(300), fetcher: github("0.4.0") });
    expect(asked).toBe(2);
    expect((await checkForUpdate({ now: later(361), fetcher: github("0.4.0") })).latest).toBe("0.4.0");
    writeFileSync(path.join(dir, "package.json"), pkg("0.4.0"));
    expect(await checkForUpdate({ now: later(362), fetcher: offline })).toMatchObject({ available: false, releases: [] });
  });

  it("goes on without a connection, keeps the last answer and does not try every time", async () => {
    expect(await checkForUpdate({ now: T0, fetcher: offline })).toMatchObject({ available: false, latest: null, checked_at: null });
    asked = 0;
    await checkForUpdate({ now: later(10), fetcher: github("0.3.0") });
    expect(asked).toBe(0);
    expect((await checkForUpdate({ now: later(31), fetcher: github("0.3.0") })).available).toBe(true);
    expect(await checkForUpdate({ now: later(500), fetcher: offline })).toMatchObject({ available: true, latest: "0.3.0", checked_at: later(31).toISOString() });
  });

  it("ignores an older or broken answer, and asks nothing when switched off", async () => {
    expect((await checkForUpdate({ now: T0, fetcher: github("0.1.0") })).available).toBe(false);
    expect((await checkForUpdate({ now: T0, force: true, fetcher: async () => "<html>" })).available).toBe(false);
    asked = 0;
    vi.stubEnv("JAT_NO_UPDATE_CHECK", "1");
    await checkForUpdate({ now: later(9999), fetcher: github("0.9.0") });
    expect(asked).toBe(0);
  });
});

describe("applyUpdate", () => {
  let official: string;
  let copy: string;
  const git = (cwd: string, ...args: string[]) => {
    const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });
    if (r.status !== 0) throw new Error(r.stderr);
    return r.stdout.trim();
  };
  const commit = (cwd: string, file: string, text: string) => {
    writeFileSync(path.join(cwd, file), text);
    git(cwd, "add", file);
    git(cwd, "commit", "-qm", file);
  };
  const apply = (install = vi.fn(() => true)) => ({ result: applyUpdate({ root: copy, repo: official, install }), install });
  const version = () => (JSON.parse(readFileSync(path.join(copy, "package.json"), "utf8")) as { version: string }).version;

  beforeEach(() => {
    official = path.join(dir, "official");
    copy = path.join(dir, "copy");
    mkdirSync(official);
    git(official, "init", "-q", "-b", "main");
    commit(official, "package.json", pkg("0.2.0"));
    git(dir, "clone", "-q", official, copy);
    commit(official, "package.json", pkg("0.3.0"));
  });

  it("moves to the new version, installs packages and leaves the owner's files alone", () => {
    writeFileSync(path.join(copy, "my-notes.txt"), "mine");
    const { result, install } = apply();
    expect(result).toEqual({ ok: true, from: "0.2.0", to: "0.3.0", changed: true });
    expect(install).toHaveBeenCalledWith(copy);
    expect(version()).toBe("0.3.0");
    expect(readFileSync(path.join(copy, "my-notes.txt"), "utf8")).toBe("mine");
    expect(apply().result).toEqual({ ok: true, from: "0.3.0", to: "0.3.0", changed: false });
  });

  it("refuses when tracked files were changed", () => {
    writeFileSync(path.join(copy, "package.json"), "edited");
    const { result, install } = apply();
    expect(result).toMatchObject({ ok: false, code: "UPDATE_LOCAL_CHANGES", files: ["package.json"] });
    expect(install).not.toHaveBeenCalled();
    expect(readFileSync(path.join(copy, "package.json"), "utf8")).toBe("edited");
  });

  it("refuses on another branch, with own commits, without git and without a connection", () => {
    git(copy, "checkout", "-q", "-b", "mine");
    expect(apply().result).toMatchObject({ code: "UPDATE_NOT_ON_MAIN" });
    git(copy, "checkout", "-q", "main");
    expect(applyUpdate({ root: copy, repo: path.join(dir, "nowhere"), install: () => true })).toMatchObject({ code: "UPDATE_DOWNLOAD_FAILED" });
    commit(copy, "own.txt", "own");
    expect(apply().result).toMatchObject({ code: "UPDATE_DIVERGED" });
    expect(version()).toBe("0.2.0");
    expect(applyUpdate({ root: dir, repo: official })).toMatchObject({ code: "UPDATE_NOT_A_CLONE" });
  });

  it("refuses when a new file would replace one of the owner's", () => {
    writeFileSync(path.join(copy, "new.txt"), "mine");
    commit(official, "new.txt", "theirs");
    expect(apply().result).toMatchObject({ code: "UPDATE_DIVERGED" });
    expect(readFileSync(path.join(copy, "new.txt"), "utf8")).toBe("mine");
  });

  it("says so when the packages cannot be installed; trying again finishes it", () => {
    expect(apply(vi.fn(() => false)).result).toMatchObject({ code: "UPDATE_INSTALL_FAILED" });
    expect(apply().result).toMatchObject({ ok: true });
  });

  it("waits for an open run, but not for one left open long ago", () => {
    const t = openTempDb();
    try {
      insertRun(t.db, { profile: "ayse", mode: "real", now: new Date("2026-12-25T08:00:00Z") });
      const run = (at: string) => runUpdate(t.db, { root: copy, repo: official, install: () => true }, new Date(at));
      expect(() => run("2026-12-25T09:00:00Z")).toThrow(expect.objectContaining({ code: "RUN_OPEN" }));
      expect(version()).toBe("0.2.0");
      expect(run("2026-12-26T09:00:00Z")).toMatchObject({ to: "0.3.0" });
    } finally {
      t.cleanup();
    }
  });
});
