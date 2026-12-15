import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cvBuild, cvCheck } from "@/cli/commands/cv";
import { sha256Hex } from "@/io/cv/build";
import { lastCvBuild } from "@/io/cv/record";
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

  it("two pages: exit 2, no PDF, nothing recorded", () => {
    copyFileSync(path.join(FIXTURES, "two-page.tex"), tex);
    const out = path.join(app, "cv.pdf");
    const r = jat("cv", "build", "example", "--tex", tex, "--out", out);
    expect(r.status).toBe(2);
    expect(r.json).toMatchObject({ ok: false, code: "CV_NOT_ONE_PAGE", pages: 2 });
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
