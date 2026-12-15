import { spawnSync } from "node:child_process";
import { appendFileSync, copyFileSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runPreflight } from "@/cli/commands/preflight";
import { latexToSegments } from "@/core/cv/plaintext";
import type { PreflightIssue } from "@/core/profile/preflight";
import { cvIssue } from "@/io/cv/issues";
import { importCv, previewPath } from "@/io/cv/master";
import { makeCvPreflightCheck } from "@/io/cv/preflight";
import { fakeTectonic, makePdf } from "@/io/cv/testing";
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

const setCv = (profile: string, mode: string, maxPages: number) => {
  const file = path.join(tmp.dir(profile), "profile.yaml");
  const text = readFileSync(file, "utf8").replace(/mode: \w+/, `mode: ${mode}`).replace(/max_pages: \d/, `max_pages: ${maxPages}`);
  writeFileSync(file, text);
};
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
    ["as_is", "broken.tex", "CV_BUILD_FAILED"],
    ["as_is", "two-page.tex", "CV_TOO_MANY_PAGES"],
    ["tailored", "broken.tex", "CV_BUILD_FAILED"],
    ["tailored", "two-page.tex", "CV_TOO_MANY_PAGES"],
  ])("%s: %s as main.tex with a limit of one page is %s", async (mode, fixture, code) => {
    setCv("example", mode, 1);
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

describe('preflight check "cv": the uploaded PDF is sent as it is, no LaTeX needed', () => {
  const WORDS = Array.from({ length: 12 }, (_, i) => `Built service number ${i} with Java and Docker`);
  // Nothing may need a compiler here: this one cannot start.
  const check = async () => (await makeCvPreflightCheck({ tectonic: "/nonexistent/tectonic" })({ ...ctx, profile: "ayse" })).problems;
  const put = (pages: string[][]) => writeFileSync(path.join(tmp.dir("ayse"), "cv", "source.pdf"), makePdf(pages));
  beforeEach(() => {
    tmp.cleanup();
    tmp = useTempProfiles(["example", "ayse"]); // the example's main.tex is there too; the PDF wins
  });

  it("two readable pages are fine; the profile folder is left as it was", async () => {
    put([WORDS, ["Second page"]]);
    expect(await check()).toEqual([]);
    expect(readdirSync(path.join(tmp.dir("ayse"), "cv")).sort()).toEqual(["README.md", "main.tex", "source.pdf"]);
  });

  it("through runPreflight, with no tectonic on PATH", async () => {
    put([WORDS]);
    const previous = process.env.PATH;
    process.env.PATH = "/nonexistent";
    try {
      const report = await runPreflight("ayse", { now: NOW, db: tdb.db, skip: ["mail"] });
      expect(report.problems.filter((p) => p.file.startsWith("cv/"))).toEqual([]);
      setCv("ayse", "tailored", 2);
      const tailored = await runPreflight("ayse", { now: NOW, db: tdb.db, skip: ["mail"] });
      expect(tailored.problems.filter((p) => p.file.startsWith("cv/")).map((p) => p.code)).toEqual(["CV_IS_EXAMPLE"]);
    } finally {
      process.env.PATH = previous;
    }
  });

  it("three pages with a limit of two are red; with three they are not", async () => {
    put([WORDS, ["Two"], ["Three"]]);
    expect(await check()).toEqual([{ code: "CV_TOO_MANY_PAGES", file: "cv/source.pdf", path: "", message_tr: expect.stringContaining("3 sayfa, sınır 2") }]);
    setCv("ayse", "as_is", 3);
    expect(await check()).toEqual([]);
  });

  it("a scan, a broken file and the compiled example CV are red", async () => {
    put([["x"]]);
    expect(await check()).toMatchObject([{ code: "CV_TEXT_UNREADABLE", file: "cv/source.pdf" }]);
    writeFileSync(path.join(tmp.dir("ayse"), "cv", "source.pdf"), "%PDF-1.7\nnot really");
    expect(await check()).toMatchObject([{ code: "CV_NOT_PDF", file: "cv/source.pdf" }]);
    put([latexToSegments(readFileSync(path.join(EXAMPLE_DIR, "cv", "main.tex"), "utf8"))]);
    expect(await check()).toMatchObject([{ code: "CV_IS_EXAMPLE", file: "cv/source.pdf" }]);
  });

  it("no CV at all is CV_MISSING; a .tex needs the compiler", async () => {
    rmSync(path.join(tmp.dir("ayse"), "cv", "main.tex"));
    expect(await check()).toMatchObject([{ code: "CV_MISSING" }]);
    writeFileSync(path.join(tmp.dir("ayse"), "cv", "main.tex"), "\\documentclass{article}\\begin{document}Ayse\\end{document}");
    expect(await check()).toMatchObject([{ code: "CV_BUILD_FAILED", message_tr: expect.stringContaining("tectonic bulunamadı") }]);
  });

  it("a .tex that is already built is not compiled again", async () => {
    rmSync(path.join(tmp.dir("ayse"), "cv", "main.tex"));
    const tex = { name: "cv.tex", bytes: Buffer.from("\\documentclass{article}\n\\begin{document}\nAyse\n\\end{document}\n") };
    await importCv("ayse", tex, { db: tdb.db, build: { tectonic: fakeTectonic(tmp.root, makePdf([["Ayse"]])) } });
    expect(await check()).toEqual([]);
    expect(previewPath("ayse").startsWith(tmp.root)).toBe(true);
    writeFileSync(previewPath("ayse"), "%PDF-1.4 something else");
    expect(await check()).toMatchObject([{ code: "CV_BUILD_FAILED" }]);
  });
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
    const i = cvIssue({ ok: false, code: "CV_BUILD_TIMEOUT", message: "x" }, 2);
    expect(i).toMatchObject({ code: "CV_BUILD_TIMEOUT", file: "cv/main.tex" });
    expect(i.message_tr).toContain("pnpm -s jat doctor --warm");
  });

  it("the tracked example folder holds no PDF", () => {
    expect(readdirSync(path.join(EXAMPLE_DIR, "cv")).filter((f) => f.endsWith(".pdf"))).toEqual([]);
  });
});
