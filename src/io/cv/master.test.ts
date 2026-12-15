import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cvVerdict, importCv, loadCvView, resolveCvFile } from "@/io/cv/master";
import { fakeTectonic, makePdf } from "@/io/cv/testing";
import { type TempDb, openTempDb } from "@/io/db/repo/test-db";
import { createProfile } from "@/io/profile/create";
import { EXAMPLE_DIR, type TempProfiles, useTempProfiles } from "@/io/profile/testing";

const P = "ayse";
const NOW = new Date("2026-12-15T10:15:02.123Z");
const TEX = (body: string) => `\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}\n`;

let tmp: TempProfiles;
let tdb: TempDb;
let data: string;
let onePage: string;
let twoPages: string;
let broken: string;
beforeEach(async () => {
  tdb = openTempDb();
  tmp = useTempProfiles(["example"]);
  data = mkdtempSync(path.join(os.tmpdir(), "jat-master-"));
  process.env.JAT_DATA_DIR = path.join(data, "data");
  onePage = fakeTectonic(data, makePdf([["One"]]), "one");
  twoPages = fakeTectonic(data, makePdf([["One"], ["Two"]]), "two");
  broken = fakeTectonic(data, null, "broken");
  await createProfile(P);
});
afterEach(() => {
  delete process.env.JAT_DATA_DIR;
  rmSync(data, { recursive: true, force: true });
  tmp.cleanup();
  tdb.cleanup();
});

const cv = (...parts: string[]) => path.join(tmp.dir(P), "cv", ...parts);
const upload = (name: string, content: string | Buffer, tectonic = onePage, now = NOW) =>
  importCv(P, { name, bytes: Buffer.from(content) }, { db: tdb.db, now, build: { tectonic } });
const view = () => loadCvView(tdb.db, P);

describe("importCv: .tex", () => {
  it("writes cv/main.tex, builds it and shows it as ready with a preview", async () => {
    const r = await upload("../../evil name.tex", TEX("Ayse"));
    expect(r).toMatchObject({ ok: true, kind: "tex", backup: null, commented_out: 0, build: { pages: 1, problem: null } });
    expect(readFileSync(cv("main.tex"), "utf8")).toBe(TEX("Ayse"));
    expect(readdirSync(cv())).toEqual(["main.tex"]); // fixed name, and no PDF in the profile
    expect(view()).toEqual({ state: "ready", pages: 1, problem: null, log: [], preview: true, source: null });
    if (r.ok && r.kind === "tex") expect(cvVerdict(r.build)).toEqual({ problems: [] });
  });

  it("keeps the previous file under a timestamped name, every time", async () => {
    await upload("a.tex", TEX("first"));
    const second = await upload("a.tex", TEX("second"));
    const third = await upload("a.tex", TEX("third")); // same instant
    expect(second).toMatchObject({ backup: cv("backup", "main-20261215-101502123.tex") });
    expect(third).toMatchObject({ backup: cv("backup", "main-20261215-101502123-1.tex") });
    expect(readFileSync(cv("backup", "main-20261215-101502123.tex"), "utf8")).toBe(TEX("first"));
    expect(readFileSync(cv("backup", "main-20261215-101502123-1.tex"), "utf8")).toBe(TEX("second"));
    expect(await upload("a.tex", TEX("third"))).toMatchObject({ ok: true, backup: null }); // nothing changed
    expect(readdirSync(cv("backup"))).toHaveLength(2);
  });

  it("two pages: the verdict is red, but the PDF can be looked at", async () => {
    const r = await upload("cv.tex", TEX("long"), twoPages);
    expect(r).toMatchObject({ ok: true, build: { pages: 2, problem: { code: "CV_NOT_ONE_PAGE" } } });
    expect(view()).toMatchObject({ state: "too_long", pages: 2, preview: true, problem: expect.stringContaining("2 sayfa") });
    if (r.ok && r.kind === "tex") expect(cvVerdict(r.build).problems).toHaveLength(1);
  });

  it("a build error shows the log and takes the earlier preview away", async () => {
    await upload("cv.tex", TEX("good"));
    expect(await upload("cv.tex", TEX("\\oops"), broken)).toMatchObject({ ok: true, build: { problem: { code: "CV_BUILD_FAILED" } } });
    expect(view()).toMatchObject({ state: "failed", preview: false, log: ["! Undefined control sequence."] });
    expect(resolveCvFile(P, "cv.pdf")).toBeNull();
  });

  it("a computer without tectonic is told what to install", async () => {
    await upload("cv.tex", TEX("x"), path.join(data, "no-such-binary"));
    expect(view()).toMatchObject({ state: "failed", problem: expect.stringContaining("tectonic") });
    expect(view().problem).toMatch(/kur/);
  });

  it("comments out the pdfTeX-only lines of the stock template", async () => {
    const r = await upload("cv.tex", TEX("x").replace("\n", "\n\\input{glyphtounicode}\n\\pdfgentounicode=1\n"));
    expect(r).toMatchObject({ ok: true, commented_out: 2 });
    expect(readFileSync(cv("main.tex"), "utf8")).not.toMatch(/^\\(input|pdfgentounicode)/m);
  });

  it("an edit by hand after the build is 'unbuilt', without the old preview", async () => {
    await upload("cv.tex", TEX("x"));
    writeFileSync(cv("main.tex"), TEX("edited"));
    expect(view()).toMatchObject({ state: "unbuilt", preview: false, pages: null });
  });
});

describe("importCv: .pdf", () => {
  const resume = makePdf([Array.from({ length: 12 }, (_, i) => `Built service number ${i} with Java and Docker`), ["Second page"]]);

  it("stores cv/source.pdf, says how many pages and that it waits for /jat-setup", async () => {
    expect(await upload("Ayse CV.pdf", resume)).toEqual({ ok: true, kind: "pdf", pages: 2, readable_text: true, backup: null });
    expect(readFileSync(cv("source.pdf")).equals(resume)).toBe(true);
    expect(view()).toMatchObject({ state: "pdf_waiting", source: { waiting: true } });
    expect(resolveCvFile(P, "source.pdf")).toMatchObject({ contentType: "application/pdf", name: "source.pdf" });
  });

  it("a replaced PDF is backed up; a PDF without text is accepted but flagged", async () => {
    await upload("a.pdf", resume);
    const scan = await upload("b.pdf", makePdf([["x"]]));
    expect(scan).toMatchObject({ ok: true, readable_text: false, backup: cv("backup", "source-20261215-101502123.pdf") });
  });

  it("refuses bytes that only start like a PDF, and keeps what was there", async () => {
    await upload("a.pdf", resume);
    expect(await upload("b.pdf", "%PDF-1.7\nnot really")).toMatchObject({ ok: false, code: "CV_NOT_PDF" });
    expect(readFileSync(cv("source.pdf")).equals(resume)).toBe(true);
    expect(existsSync(cv("backup"))).toBe(false);
  });
});

describe("importCv refuses", () => {
  it("wrong content, without touching the CV that is there", async () => {
    await upload("cv.tex", TEX("mine"));
    expect(await upload("cv.tex", `<html>${TEX("x")}</html>`)).toMatchObject({ ok: false, code: "CV_NOT_TEX" });
    expect(await upload("cv.tex", Buffer.alloc(5 * 1024 * 1024 + 1, "a"))).toMatchObject({ ok: false, code: "CV_FILE_TOO_BIG" });
    expect(readFileSync(cv("main.tex"), "utf8")).toBe(TEX("mine"));
    expect(view().state).toBe("ready");
  });

  it("the example CV, and any upload into the tracked example profile", async () => {
    const example = readFileSync(path.join(EXAMPLE_DIR, "cv", "main.tex"));
    expect(await upload("cv.tex", example)).toMatchObject({ ok: false, code: "CV_IS_EXAMPLE" });
    expect(view().state).toBe("none");
    const own = { name: "cv.tex", bytes: Buffer.from(TEX("x")) };
    expect(await importCv("example", own, { db: tdb.db })).toMatchObject({ ok: false, code: "CV_TEMPLATE_PROFILE" });
    expect(readFileSync(path.join(tmp.dir("example"), "cv", "main.tex")).equals(example)).toBe(true);
  });

  it("a cv folder that is a link to somewhere else", async () => {
    const outside = path.join(data, "outside");
    mkdirSync(outside);
    rmSync(cv(), { recursive: true });
    symlinkSync(outside, cv());
    expect(await upload("cv.tex", TEX("x"))).toMatchObject({ ok: false, code: "CV_FOLDER_UNSAFE" });
    expect(readdirSync(outside)).toEqual([]);
  });

  it("an invalid or unknown profile", async () => {
    const file = { name: "cv.tex", bytes: Buffer.from(TEX("x")) };
    await expect(importCv("../example", file, { db: tdb.db })).rejects.toMatchObject({ code: "INVALID_PROFILE_NAME" });
    await expect(importCv("nobody", file, { db: tdb.db })).rejects.toMatchObject({ code: "PROFILE_NOT_FOUND" });
  });
});

describe("loadCvView", () => {
  it("is 'none' for a new profile and 'example' for one that still has the invented CV", () => {
    expect(view()).toEqual({ state: "none", pages: null, problem: null, log: [], preview: false, source: null });
    writeFileSync(cv("main.tex"), readFileSync(path.join(EXAMPLE_DIR, "cv", "main.tex")));
    expect(view().state).toBe("example");
  });

  it("a PDF newer than main.tex is waiting; an older one is not", async () => {
    await upload("cv.pdf", makePdf([["x"]]));
    await new Promise((r) => setTimeout(r, 20));
    await upload("cv.tex", TEX("x"));
    expect(view()).toMatchObject({ state: "ready", source: { waiting: false } });
    await new Promise((r) => setTimeout(r, 20));
    await upload("cv.pdf", makePdf([["y"]]));
    expect(view()).toMatchObject({ state: "ready", source: { waiting: true } });
  });
});

describe("resolveCvFile", () => {
  it("serves only the two known names of an existing profile", async () => {
    await upload("cv.tex", TEX("x"));
    expect(resolveCvFile(P, "cv.pdf")).not.toBeNull();
    for (const name of ["main.tex", "source.pdf", "../profile.yaml", "cv.pdf/", "CV.PDF", "backup", "", null, undefined, "__proto__"]) {
      expect(resolveCvFile(P, name), String(name)).toBeNull();
    }
    expect(resolveCvFile("nobody", "cv.pdf")).toBeNull();
    expect(resolveCvFile(`../data/${P}`, "cv.pdf")).toBeNull();
  });

  it("does not follow a link out of the profile", () => {
    writeFileSync(path.join(data, "secret.pdf"), "%PDF-");
    symlinkSync(path.join(data, "secret.pdf"), cv("source.pdf"));
    expect(resolveCvFile(P, "source.pdf")).toBeNull();
  });
});
