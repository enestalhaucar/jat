import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MASTER_CV_KV_KEY, type MasterCvRecord, activeCvSource, buildProblem, importCv, resolveCvFile } from "@/io/cv/master";
import { fakeTectonic, makePdf } from "@/io/cv/testing";
import { loadCvView } from "@/io/cv/view";
import { kvGet, kvSet } from "@/io/db/repo";
import { type TempDb, openTempDb } from "@/io/db/repo/test-db";
import { createProfile } from "@/io/profile/create";
import { EXAMPLE_DIR, type TempProfiles, useTempProfiles } from "@/io/profile/testing";

const P = "ayse";
const NOW = new Date("2026-12-15T10:15:02.123Z");
const resume = makePdf([Array.from({ length: 12 }, (_, i) => `Built service number ${i} with Java and Docker`), ["Second page"]]);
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
/** profile.yaml > cv, as the owner would set it. */
const setCv = (from: string, to: string) => {
  const file = path.join(tmp.dir(P), "profile.yaml");
  const text = readFileSync(file, "utf8");
  expect(text).toContain(from);
  writeFileSync(file, text.replace(from, to));
};
const TAILORED = ["mode: as_is", "mode: tailored"] as const;
/** The card's fields that most tests do not care about. */
const card = { mode: "as_is", maxPages: 2, sent: null, unused: null, pages: null, problem: null, log: [], preview: false, source: null };

describe("importCv: .tex", () => {
  it("writes cv/main.tex, builds it and shows it as ready with a preview", async () => {
    const r = await upload("../../evil name.tex", TEX("Ayse"));
    expect(r).toMatchObject({ ok: true, kind: "tex", backup: null, commented_out: 0, build: { pages: 1, problem: null } });
    expect(readFileSync(cv("main.tex"), "utf8")).toBe(TEX("Ayse"));
    expect(readdirSync(cv()).sort()).toEqual(["active.json", "main.tex"]); // fixed name, and no PDF in the profile
    expect(await view()).toEqual({ ...card, state: "ready", sent: "tex", pages: 1, preview: true });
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

  it("two pages are fine until the owner's limit is one; the PDF can be looked at either way", async () => {
    expect(await upload("cv.tex", TEX("long"), twoPages)).toMatchObject({ ok: true, build: { pages: 2, problem: null } });
    expect(await view()).toMatchObject({ state: "ready", pages: 2 });
    setCv("max_pages: 2", "max_pages: 1"); // no new build needed
    expect(await view()).toMatchObject({ state: "too_long", pages: 2, preview: true, problem: expect.stringContaining("2 sayfa, sınır 1") });
    expect(await upload("cv.tex", TEX("long"), twoPages)).toMatchObject({ build: { problem: { code: "CV_TOO_MANY_PAGES" } } });
  });

  it("a build remembered by an older version is judged by its pages, and built again before it is sent", async () => {
    await upload("cv.tex", TEX("x"), twoPages);
    const problem = { code: "CV_NOT_ONE_PAGE", file: "cv/main.tex", path: "", message_tr: "CV tek sayfa olmalı" };
    const old = { ...kvGet<MasterCvRecord>(tdb.db, P, MASTER_CV_KV_KEY)!.value, problem, pdf_hash: undefined };
    kvSet(tdb.db, P, MASTER_CV_KV_KEY, old);
    expect(buildProblem(old, 2)).toBeNull();
    expect(await view()).toMatchObject({ state: "unbuilt" });
  });

  it("a build error shows the log and takes the earlier preview away", async () => {
    await upload("cv.tex", TEX("good"));
    expect(await upload("cv.tex", TEX("\\oops"), broken)).toMatchObject({ ok: true, build: { problem: { code: "CV_BUILD_FAILED" } } });
    expect(await view()).toMatchObject({ state: "failed", preview: false, log: ["! Undefined control sequence."] });
    expect(resolveCvFile(P, "cv.pdf")).toBeNull();
  });

  it("a computer without tectonic is told what to install", async () => {
    await upload("cv.tex", TEX("x"), path.join(data, "no-such-binary"));
    expect(await view()).toMatchObject({ state: "failed", problem: expect.stringContaining("tectonic") });
    expect((await view()).problem).toMatch(/kur/);
  });

  it("comments out the pdfTeX-only lines of the stock template", async () => {
    const r = await upload("cv.tex", TEX("x").replace("\n", "\n\\input{glyphtounicode}\n\\pdfgentounicode=1\n"));
    expect(r).toMatchObject({ ok: true, commented_out: 2 });
    expect(readFileSync(cv("main.tex"), "utf8")).not.toMatch(/^\\(input|pdfgentounicode)/m);
  });

  it("an edit by hand after the build is 'unbuilt', without the old preview", async () => {
    await upload("cv.tex", TEX("x"));
    writeFileSync(cv("main.tex"), TEX("edited"));
    expect(await view()).toMatchObject({ state: "unbuilt", preview: false, pages: null });
  });
});

describe("importCv: .pdf", () => {
  it("stores cv/source.pdf byte for byte; it is ready to be sent", async () => {
    expect(await upload("Ayse CV.pdf", resume)).toEqual({ ok: true, kind: "pdf", mode: "as_is", pages: 2, readable_text: true, backup: null, problem: null });
    expect(readFileSync(cv("source.pdf")).equals(resume)).toBe(true);
    expect(await view()).toEqual({ ...card, state: "ready", sent: "pdf", pages: 2, source: { waiting: false } });
    expect(resolveCvFile(P, "source.pdf")).toMatchObject({ contentType: "application/pdf", name: "source.pdf" });
  });

  it("a replaced PDF is backed up; a PDF without text is accepted but flagged", async () => {
    await upload("a.pdf", resume);
    const scan = await upload("b.pdf", makePdf([["x"]]));
    expect(scan).toMatchObject({ ok: true, readable_text: false, backup: cv("backup", "source-20261215-101502123.pdf"), problem: { code: "CV_TEXT_UNREADABLE" } });
    expect(await view()).toMatchObject({ state: "unusable", problem: expect.stringContaining("okunabilir yazı yok") });
  });

  it("with tailoring it waits for /jat-setup", async () => {
    setCv(...TAILORED);
    expect(await upload("a.pdf", resume)).toMatchObject({ ok: true, mode: "tailored" });
    expect(await view()).toEqual({ ...card, mode: "tailored", state: "pdf_waiting", source: { waiting: true } });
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
    expect((await view()).state).toBe("ready");
  });

  it("the example CV, and any upload into the tracked example profile", async () => {
    const example = readFileSync(path.join(EXAMPLE_DIR, "cv", "main.tex"));
    expect(await upload("cv.tex", example)).toMatchObject({ ok: false, code: "CV_IS_EXAMPLE" });
    expect((await view()).state).toBe("none");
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
  it("is 'none' for a new profile and 'example' for one that still has the invented CV", async () => {
    expect(await view()).toEqual({ ...card, state: "none" });
    writeFileSync(cv("main.tex"), readFileSync(path.join(EXAMPLE_DIR, "cv", "main.tex")));
    expect((await view()).state).toBe("example");
  });

  it("with tailoring, a PDF newer than main.tex is waiting; an older one is not", async () => {
    setCv(...TAILORED);
    await upload("cv.pdf", makePdf([["x"]]));
    await new Promise((r) => setTimeout(r, 20));
    await upload("cv.tex", TEX("x"));
    expect(await view()).toMatchObject({ state: "ready", source: { waiting: false } });
    await new Promise((r) => setTimeout(r, 20));
    await upload("cv.pdf", makePdf([["y"]]));
    expect(await view()).toMatchObject({ state: "ready", source: { waiting: true } });
  });
});

describe("which CV is sent (cv.mode as_is)", () => {
  it("the one uploaded last, whatever the file times say", async () => {
    await upload("cv.pdf", resume);
    await upload("cv.tex", TEX("x"));
    utimesSync(cv("source.pdf"), new Date("2030-01-01"), new Date("2030-01-01"));
    expect(activeCvSource(P)).toBe("tex");
    expect(await view()).toMatchObject({ state: "ready", sent: "tex", unused: "pdf", pages: 1 });
    await upload("again.pdf", resume); // the same bytes: nothing to write, but it is the owner's choice now
    expect(activeCvSource(P)).toBe("pdf");
    expect(await view()).toMatchObject({ state: "ready", sent: "pdf", unused: "tex", pages: 2 });
  });

  it("a .tex written from the CV that is here does not replace it", async () => {
    await upload("cv.pdf", resume);
    const draft = { name: "draft.tex", bytes: Buffer.from(TEX("converted")) };
    await importCv(P, draft, { db: tdb.db, draft: true, build: { tectonic: onePage } });
    expect(readFileSync(cv("main.tex"), "utf8")).toBe(TEX("converted"));
    expect(activeCvSource(P)).toBe("pdf");
  });

  it("files without a record: the PDF; only one file: that one", async () => {
    expect(activeCvSource(P)).toBeNull();
    writeFileSync(cv("main.tex"), TEX("x"));
    expect(activeCvSource(P)).toBe("tex");
    writeFileSync(cv("source.pdf"), resume);
    expect(activeCvSource(P)).toBe("pdf");
    writeFileSync(cv("active.json"), "{broken");
    expect(activeCvSource(P)).toBe("pdf");
  });

  it("a removed file falls back to the other one", async () => {
    await upload("cv.pdf", resume);
    await upload("cv.tex", TEX("x"));
    rmSync(cv("main.tex"));
    expect(await view()).toMatchObject({ state: "ready", sent: "pdf", unused: null });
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
