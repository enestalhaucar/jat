import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cvBuild, cvCheck, cvCompareSource, cvImport } from "@/cli/commands/cv";
import { sha256Hex } from "@/io/cv/build";
import { activeCvSource } from "@/io/cv/master";
import { lastCvBuild } from "@/io/cv/record";
import { fakeTectonic, makePdf } from "@/io/cv/testing";
import { type TempDb, openTempDb } from "@/io/db/repo/test-db";
import { type TempProfiles, runJat, useTempProfiles } from "@/io/profile/testing";

const FIXTURES = path.resolve("src/io/cv/__fixtures__");
const HAS_TECTONIC = spawnSync("tectonic", ["--version"], { encoding: "utf8" }).status === 0;
const SLOW = 60_000;

if (!HAS_TECTONIC) console.warn("[jat cv tests] tectonic is not on PATH: compile tests are skipped");

let tmp: TempProfiles;
let tdb: TempDb;
let root: string;
let app: string;
let tex: string;
let previousData: string | undefined;
beforeEach(() => {
  tdb = openTempDb();
  tmp = useTempProfiles(["example"]);
  root = mkdtempSync(path.join(os.tmpdir(), "jat-cv-cli-"));
  previousData = process.env.JAT_DATA_DIR;
  process.env.JAT_DATA_DIR = path.join(root, "data");
  app = path.join(root, "data", "example", "applications", "acme-1");
  mkdirSync(app, { recursive: true });
  tex = path.join(app, "cv.tex");
  copyFileSync(path.join(tmp.dir(), "cv", "main.tex"), tex);
});
afterEach(() => {
  if (previousData === undefined) delete process.env.JAT_DATA_DIR;
  else process.env.JAT_DATA_DIR = previousData;
  rmSync(root, { recursive: true, force: true });
  tmp.cleanup();
  tdb.cleanup();
});

const jat = (...args: string[]) => runJat(args, tmp.profilesDir);

describe.skipIf(!HAS_TECTONIC)("jat cv build", () => {
  it("prints {ok, pages, hash, pdf}, writes the PDF and records the hash", () => {
    const out = path.join(app, "cv.pdf");
    const r = jat("cv", "build", "example", "--tex", tex, "--out", out);
    const hash = sha256Hex(readFileSync(tex));
    expect(r.status).toBe(0);
    expect(r.json).toEqual({ ok: true, pages: 1, hash, pdf: expect.stringMatching(/acme-1\/cv\.pdf$/), pdf_hash: sha256Hex(readFileSync(out)) });
    expect(existsSync(out)).toBe(true);
    expect(lastCvBuild(tdb.db, "example", tex)).toMatchObject({ hash, pages: 1, pdf_hash: sha256Hex(readFileSync(out)) });
  }, SLOW);

  it("more pages than cv.max_pages: exit 2, no PDF, nothing recorded", () => {
    copyFileSync(path.join(FIXTURES, "two-page.tex"), tex);
    const out = path.join(app, "cv.pdf");
    const yaml = path.join(tmp.dir(), "profile.yaml");
    writeFileSync(yaml, readFileSync(yaml, "utf8").replace("max_pages: 2", "max_pages: 1"));
    const r = jat("cv", "build", "example", "--tex", tex, "--out", out);
    expect(r.status).toBe(2);
    expect(r.json).toMatchObject({ ok: false, code: "CV_TOO_MANY_PAGES", pages: 2 });
    expect(existsSync(out)).toBe(false);
    expect(lastCvBuild(tdb.db, "example", tex)).toBeUndefined();
  }, SLOW);

  it("broken LaTeX: exit 2 with the log tail", () => {
    copyFileSync(path.join(FIXTURES, "broken.tex"), tex);
    const r = jat("cv", "build", "example", "--tex", tex, "--out", path.join(app, "cv.pdf"));
    expect(r.status).toBe(2);
    expect(r.json).toMatchObject({ ok: false, code: "CV_BUILD_FAILED", log: expect.any(Array) });
  }, SLOW);
});

describe("jat cv check", () => {
  it("an unchanged copy passes", () => {
    const r = jat("cv", "check", "example", "--tex", tex);
    expect(r.status).toBe(0);
    expect(r.json).toEqual({ ok: true, errors: [], warnings: [] });
  }, SLOW);

  it("a fabricated skill exits 2 with CV_FABRICATION", () => {
    writeFileSync(tex, readFileSync(tex, "utf8").replace("Docker, Kafka, Git", "Docker, Kubernetes, Kafka, Git"));
    const r = jat("cv", "check", "example", "--tex", tex);
    expect(r.status).toBe(2);
    expect(r.json).toMatchObject({ ok: false, code: "CV_FABRICATION", errors: [{ token: "Kubernetes", kind: "tech" }] });
  }, SLOW);

  it("a profile without a master CV is CV_MISSING", () => {
    rmSync(path.join(tmp.dir(), "cv", "main.tex"));
    expect(() => cvCheck("example", { tex })).toThrow(expect.objectContaining({ code: "CV_MISSING" }));
  });
});

describe("jat cover check", () => {
  const letter = (text: string) => {
    const file = path.join(app, "cover.md");
    writeFileSync(file, text);
    return file;
  };

  it("--allow is repeatable", () => {
    const file = letter("I build REST APIs in Java. I am applying for the Platform Engineer role at Acme Payments.");
    const r = jat("cover", "check", "example", "--file", file, "--allow", "Acme Payments", "--allow", "Platform Engineer");
    expect(r.status).toBe(0);
    expect(r.json).toMatchObject({ ok: true, errors: [], problems: [] });
  }, SLOW);

  it("fabrication and length exit 2 with their codes", () => {
    const fab = jat("cover", "check", "example", "--file", letter("I have 5 years Kubernetes experience."));
    expect(fab.status).toBe(2);
    expect(fab.json).toMatchObject({ ok: false, code: "COVER_FABRICATION" });
    const long = jat("cover", "check", "example", "--file", letter("I built services in Java. ".repeat(50)));
    expect(long.status).toBe(2);
    expect(long.json).toMatchObject({ ok: false, code: "COVER_TOO_LONG", words: 250 });
  }, SLOW);
});

describe("jat cover check against the PDF that is sent", () => {
  const letter = (text: string) => {
    const file = path.join(app, "cover.md");
    writeFileSync(file, text);
    return ["cover", "check", "example", "--file", file];
  };
  const source = (lines: string[]) => writeFileSync(path.join(tmp.dir(), "cv", "source.pdf"), makePdf([lines]));
  const FILLER = Array.from({ length: 4 }, () => "Designed services, wrote tests and reviewed changes for the team");

  it("finds what the PDF does not say, and is not confused by its line ends", () => {
    source(["Ayse Kaya, backend developer at Contoso Retail since 2021", ...FILLER, "Built AI-", "assisted search and reporting services with Kotlin for stores and warehouses"]);
    expect(jat(...letter("I built AI-assisted search with Kotlin at Contoso Retail."))).toMatchObject({ status: 0, json: { ok: true, errors: [] } });
    // Java is in cv/main.tex, which is not the CV that is sent
    expect(jat(...letter("I built services in Java for 400 stores."))).toMatchObject({
      status: 2,
      json: { code: "COVER_FABRICATION", errors: [{ token: "Java", kind: "tech" }, { token: "400", kind: "number" }] },
    });
  }, SLOW);

  it("a PDF without text is an error, not a pass; with tailoring the .tex is compared", () => {
    source(["scan"]);
    const args = letter("I build REST APIs in Java.");
    expect(jat(...args)).toMatchObject({ status: 2, json: { code: "CV_TEXT_UNREADABLE" } });
    expect(jat("profile", "set", "example", "--path", "cv.mode", "--value", "tailored").status).toBe(0);
    expect(jat(...args)).toMatchObject({ status: 0, json: { ok: true } });
  }, SLOW);
});

describe("jat cv import", () => {
  const TEX = "\\documentclass{article}\n\\begin{document}\nAyse\n\\end{document}\n";
  const cvDir = () => path.join(tmp.dir("ayse"), "cv");
  beforeEach(() => {
    expect(jat("profile", "create", "ayse").status).toBe(0);
  });

  it("takes a .tex or a .pdf from anywhere on the computer, under the fixed names", async () => {
    const mine = path.join(root, "My CV.tex");
    writeFileSync(mine, TEX);
    const build = { tectonic: fakeTectonic(root, makePdf([["Ayse"]])) };
    expect(await cvImport("ayse", { file: mine }, { db: tdb.db, build })).toMatchObject({ ok: true, kind: "tex", build: { pages: 1, problem: null } });
    expect(readFileSync(path.join(cvDir(), "main.tex"), "utf8")).toBe(TEX);

    const pdf = path.join(root, "My CV.pdf");
    writeFileSync(pdf, makePdf([["a"], ["b"]]));
    const r = jat("cv", "import", "ayse", "--file", pdf);
    expect(r).toMatchObject({ status: 0, json: { ok: true, kind: "pdf", pages: 2, readable_text: false } });
    expect(existsSync(path.join(cvDir(), "source.pdf"))).toBe(true);
    expect(activeCvSource("ayse")).toBe("pdf");

    // What /jat-setup wrote from that PDF becomes the master CV, not the CV that is sent.
    const draft = path.join(cvDir(), "draft.tex");
    writeFileSync(draft, TEX.replace("Ayse", "Ayse Kaya"));
    await cvImport("ayse", { file: draft }, { db: tdb.db, build });
    expect(readFileSync(path.join(cvDir(), "main.tex"), "utf8")).toContain("Ayse Kaya");
    expect(activeCvSource("ayse")).toBe("pdf");
    await cvImport("ayse", { file: mine }, { db: tdb.db, build });
    expect(activeCvSource("ayse")).toBe("tex");
  });

  it("refuses other files, folders and missing paths with exit 2", async () => {
    const fake = path.join(root, "cv.pdf");
    writeFileSync(fake, "no pdf");
    expect(jat("cv", "import", "ayse", "--file", fake)).toMatchObject({ status: 2, json: { code: "CV_NOT_PDF" } });
    const cases: [string, string][] = [[path.join(root, "nope.tex"), "FILE_NOT_FOUND"], [root, "FILE_NOT_FOUND"]];
    for (const [file, code] of cases) await expect(cvImport("ayse", { file }, { db: tdb.db })).rejects.toMatchObject({ code });
    await expect(cvImport("example", { file: tex }, { db: tdb.db })).rejects.toMatchObject({ code: "CV_TEMPLATE_PROFILE" });
  });
});

describe("jat cv compare-source", () => {
  const LINES = [
    "Ayse Kaya, backend developer with Java and Docker since 2021",
    "Contoso Retail, Istanbul: built payment services used by 40 stores and moved the nightly reports to Kafka consumers",
    "Designed database schemas, wrote integration tests, reviewed changes, documented releases and mentored interns",
    "Studied computer engineering, speaks Turkish and English, enjoys automation, monitoring and careful refactoring",
  ];
  const doc = (body: string) => `\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}\n`;
  const source = (lines: string[]) => writeFileSync(path.join(tmp.dir(), "cv", "source.pdf"), makePdf([lines]));
  const draft = (body: string) => {
    const file = path.join(tmp.dir(), "cv", "draft.tex");
    writeFileSync(file, doc(body));
    return file;
  };

  it("a faithful draft passes; an added fact exits 2 with CV_SOURCE_MISMATCH", () => {
    source(LINES);
    const ok = jat("cv", "compare-source", "example", "--tex", draft(LINES.join("\n\n")));
    expect(ok).toMatchObject({ status: 0, json: { ok: true, source_pages: 1, errors: [], dropped: [], coverage: 1 } });
    const bad = jat("cv", "compare-source", "example", "--tex", draft(LINES.join("\n\n").replace("40 stores", "400 stores")));
    expect(bad).toMatchObject({ status: 2, json: { ok: false, code: "CV_SOURCE_MISMATCH", errors: [{ token: "400", kind: "number" }], dropped: [{ token: "40", kind: "number" }] } });
  }, SLOW);

  it("says so when the PDF has no usable text, or another CV's text", async () => {
    source(["scan"]);
    expect(await cvCompareSource("example", { tex: draft(LINES[0]!) })).toMatchObject({ ok: false, code: "CV_SOURCE_UNREADABLE" });
    source(LINES);
    expect(await cvCompareSource("example", {})).toMatchObject({ ok: false, code: "CV_SOURCE_UNREADABLE" }); // main.tex is someone else's
  });

  it("needs the PDF, and keeps --tex inside the profile or the data dir", async () => {
    await expect(cvCompareSource("example", {})).rejects.toMatchObject({ code: "CV_SOURCE_MISSING" });
    source(LINES);
    writeFileSync(path.join(root, "outside.tex"), doc("x"));
    await expect(cvCompareSource("example", { tex: path.join(root, "outside.tex") })).rejects.toMatchObject({ code: "PATH_NOT_ALLOWED" });
  });
});

describe("path rules", () => {
  /** Error code of `cv check --tex p`, or undefined when the path is accepted. */
  const check = (p: string): string | undefined => {
    try {
      cvCheck("example", { tex: p });
      return undefined;
    } catch (err) {
      return (err as { code?: string }).code;
    }
  };

  it("rejects files outside, through .. and through symlinks; names missing files", () => {
    const outside = path.join(root, "outside.tex");
    copyFileSync(tex, outside);
    symlinkSync(outside, path.join(app, "link.tex"));
    expect(check(outside)).toBe("PATH_NOT_ALLOWED");
    expect(check(`${app}/../../../../outside.tex`)).toBe("PATH_NOT_ALLOWED");
    expect(check(path.join(app, "link.tex"))).toBe("PATH_NOT_ALLOWED");
    expect(check(path.join(app, "nope.tex"))).toBe("FILE_NOT_FOUND");
    expect(check(path.join(app, "cv.txt"))).toBe("INVALID_PATH");
    expect(check(path.join(tmp.dir(), "cv", "main.tex"))).toBeUndefined();
  });

  it("the CLI reports a rejected path with exit 2", () => {
    const outside = path.join(root, "cover.md");
    writeFileSync(outside, "Hello");
    const r = jat("cover", "check", "example", "--file", outside);
    expect(r.status).toBe(2);
    expect(r.json).toMatchObject({ code: "PATH_NOT_ALLOWED", path: outside });
  }, SLOW);

  it("rejects an --out outside before compiling", async () => {
    const out = path.join(root, "stolen.pdf");
    await expect(cvBuild("example", { tex, out }, { db: tdb.db })).rejects.toMatchObject({ code: "PATH_NOT_ALLOWED" });
    expect(existsSync(out)).toBe(false);
    // a dangling link inside the app folder would make the copy land outside
    const link = path.join(app, "cv.pdf");
    symlinkSync(out, link);
    await expect(cvBuild("example", { tex, out: link }, { db: tdb.db })).rejects.toMatchObject({ code: "PATH_NOT_ALLOWED" });
    expect(existsSync(out)).toBe(false);
  });
});
