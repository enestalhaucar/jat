import { spawnSync } from "node:child_process";
import { appendFileSync, copyFileSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runPreflight } from "@/cli/commands/preflight";
import type { PreflightIssue } from "@/core/profile/preflight";
import { cvIssue, makeCvPreflightCheck } from "@/io/cv/preflight";
import { type TempDb, openTempDb } from "@/io/db/repo/test-db";
import { EXAMPLE_DIR, type TempProfiles, runJat, useTempProfiles } from "@/io/profile/testing";

const FIXTURES = path.resolve("src/io/cv/__fixtures__");
const HAS_TECTONIC = spawnSync("tectonic", ["--version"], { encoding: "utf8" }).status === 0;
const SLOW = 60_000;
const NOW = new Date("2026-12-14T08:30:00.000Z");

if (!HAS_TECTONIC) console.warn("[cv preflight tests] tectonic is not on PATH: compile tests are skipped");

let tmp: TempProfiles;
let tdb: TempDb;
beforeEach(() => {
  tdb = openTempDb();
  tmp = useTempProfiles(["example"]);
});
afterEach(() => {
  tmp.cleanup();
  tdb.cleanup();
});

const cvDir = () => path.join(tmp.dir(), "cv");
const cvIssues = (issues: PreflightIssue[]) => issues.filter((i) => i.file === "cv/main.tex");
const ctx = { profile: "example", data: undefined, now: NOW };

describe.skipIf(!HAS_TECTONIC)('preflight check "cv" with tectonic', () => {
  it("is registered, passes for the example and leaves no PDF in the profile", async () => {
    const report = await runPreflight("example", { now: NOW, db: tdb.db, skip: ["mail"] });
    expect(report.checks).toEqual(["fields", "cv"]);
    expect(cvIssues(report.problems)).toEqual([]);
    expect(report.problems).toHaveLength(10); // the field problems are still listed
    expect(readdirSync(cvDir()).sort()).toEqual(["README.md", "main.tex"]);
  }, SLOW);

  it.each([
    ["broken.tex", "CV_BUILD_FAILED"],
    ["two-page.tex", "CV_NOT_ONE_PAGE"],
  ])("%s as main.tex is %s", async (fixture, code) => {
    copyFileSync(path.join(FIXTURES, fixture), path.join(cvDir(), "main.tex"));
    const report = await runPreflight("example", { now: NOW, db: tdb.db, skip: ["mail"] });
    expect(cvIssues(report.problems)).toEqual([{ code, file: "cv/main.tex", path: "", message_tr: expect.any(String) }]);
    expect(readdirSync(cvDir()).sort()).toEqual(["README.md", "main.tex"]);
  }, SLOW);

  it("jat preflight example lists only field problems", () => {
    const r = runJat(["preflight", "example", "--skip", "mail"], tmp.profilesDir);
    expect(r.status).toBe(2);
    expect(r.json.checks).toEqual(["fields", "cv"]);
    expect(cvIssues(r.json.problems as PreflightIssue[])).toEqual([]);
    expect(r.json.problems).toHaveLength(10);
  }, SLOW);
});

describe('preflight check "cv" without compiling', () => {
  it("a missing main.tex is CV_MISSING", async () => {
    rmSync(path.join(cvDir(), "main.tex"));
    const r = await makeCvPreflightCheck()(ctx);
    expect(r.problems.map((p) => p.code)).toEqual(["CV_MISSING"]);
  });

  describe("a new profile that still has the example CV", () => {
    // A compiler that cannot run: whatever gets past the example check ends as a build failure.
    const check = makeCvPreflightCheck({ tectonic: "/nonexistent/tectonic" });
    const codes = async (profile: string) => (await check({ ...ctx, profile })).problems.map((p) => p.code);
    const cvOf = (profile: string) => path.join(tmp.dir(profile), "cv", "main.tex");
    beforeEach(() => {
      tmp.cleanup();
      tmp = useTempProfiles(["example", "enes"]);
    });

    it("is CV_IS_EXAMPLE, with the owner's next step in Turkish", async () => {
      expect((await check({ ...ctx, profile: "enes" })).problems).toEqual([
        { code: "CV_IS_EXAMPLE", file: "cv/main.tex", path: "", message_tr: "cv/main.tex hâlâ örnek CV. Kendi İngilizce CV'ni koy." },
      ]);
    });

    it("also when only line endings, indentation or blank lines differ", async () => {
      writeFileSync(cvOf("enes"), `\n${readFileSync(cvOf("enes"), "utf8").replaceAll("\n", "\r\n  ")}\n\n`);
      expect(await codes("enes")).toEqual(["CV_IS_EXAMPLE"]);
    });

    it("also when the profiles folder has no example next to it", async () => {
      rmSync(tmp.dir("example"), { recursive: true });
      expect(await codes("enes")).toEqual(["CV_IS_EXAMPLE"]);
    });

    it("a CV of their own is compiled, and so is the example profile's", async () => {
      appendFileSync(cvOf("enes"), "% my own CV\n");
      expect(await codes("enes")).toEqual(["CV_BUILD_FAILED"]);
      expect(await codes("example")).toEqual(["CV_BUILD_FAILED"]);
    });
  });

  it("a timeout points to doctor --warm", () => {
    const i = cvIssue({ ok: false, code: "CV_BUILD_TIMEOUT", message: "x" });
    expect(i).toMatchObject({ code: "CV_BUILD_TIMEOUT", file: "cv/main.tex" });
    expect(i.message_tr).toContain("pnpm -s jat doctor --warm");
  });

  it("the tracked example folder holds no PDF", () => {
    expect(readdirSync(path.join(EXAMPLE_DIR, "cv")).filter((f) => f.endsWith(".pdf"))).toEqual([]);
  });
});
