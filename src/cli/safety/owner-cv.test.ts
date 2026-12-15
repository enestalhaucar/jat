import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { markApplying, markDryDone, ownerCvFor, prepareApp, type PreparedAnswer, showApp } from "@/cli/commands/app";
import { type CliFixture, cliFixture, minutes, P, refusalOf } from "@/cli/testing";
import { sha256Hex } from "@/io/cv/build";
import { importCv } from "@/io/cv/master";
import { checkOwnerCv, employerFileName } from "@/io/cv/owner";
import { fakeTectonic, makePdf } from "@/io/cv/testing";
import { resolveApplicationFile } from "@/io/dashboard/files";
import { createProfile } from "@/io/profile/create";

/** The owner's CV goes out unchanged (RULES §6.0, `cv.mode: as_is`). */

const code = (c: string) => expect.objectContaining({ code: c });
const SLOW = 120_000;
const LINES = [
  "Ayse Kaya, backend developer since 2021",
  "Contoso Retail, Istanbul: built AI-",
  "assisted search in Kotlin, used by 40 stores",
  ...Array.from({ length: 6 }, () => "Designed services, wrote tests and reviewed changes for the team"),
];
const TWO_PAGES = makePdf([LINES, ["Education: Anatolia Technical University"]]);
const OTHER = makePdf([[...LINES, "Speaks Turkish and English"], ["Second page"]]);
const TEX = "\\documentclass{article}\n\\begin{document}\nAyse Kaya builds services in Java.\n\\end{document}\n";

let fx: CliFixture;
beforeEach(async () => {
  fx = cliFixture();
  await fx.setProfile({ path: "cv.mode", value: "as_is" });
  await fx.setProfile({ path: "name", value: "Ayşe Kaya" });
  rmSync(path.join(cvDir(), "main.tex"));
  upload(TWO_PAGES);
  fx.preflight();
});
afterEach(() => fx.cleanup());

const cvDir = () => path.join(fx.profilesDir, P, "cv");
/** The profile under test is called "example", which takes no import; the file is what the import leaves. */
const upload = (pdf: Buffer) => writeFileSync(path.join(cvDir(), "source.pdf"), pdf);
const ownerCv = (build: boolean) => ownerCvFor(fx.db, P, fx.data(), { build });

async function prepare(appId: number, runId: number, over: { force?: boolean } = {}): Promise<PreparedAnswer> {
  const r = prepareApp(fx.db, P, fx.data(), { appId, runId, now: minutes(1), cv: await ownerCv(true), ...over });
  if (r.skipped) throw new Error(JSON.stringify(r));
  return r;
}
const applying = async (appId: number, runId: number) =>
  markApplying(fx.db, P, fx.data(), { appId, runId, site: "greenhouse", now: minutes(5), cv: await ownerCv(false) });
const submitted = (appId: number, p: PreparedAnswer) => fx.submitted(appId, { ...p, cv_tex: "" });

describe("from the upload to the sent application", () => {
  it("the employer gets the uploaded bytes, through every step", async () => {
    const run = fx.start("real");
    const appId = fx.posting();
    const p = await prepare(appId, run.run_id);
    expect(p).toMatchObject({
      already_prepared: false,
      cv_mode: "as_is",
      cv_source: "pdf",
      cv_pages: 2,
      cv_tex: null,
      cv_pdf_target: path.join(p.folder, "Ayse-Kaya-CV.pdf"),
      visa: { country: "TR", requires_sponsorship: false },
    });
    expect(readFileSync(p.cv_pdf_target).equals(TWO_PAGES)).toBe(true);
    expect(readdirSync(p.folder).sort()).toEqual(["Ayse-Kaya-CV.pdf", "job.json"]);

    expect(await applying(appId, run.run_id)).toMatchObject({ status: "applying" });
    const hash = sha256Hex(TWO_PAGES);
    expect(fx.app(appId)).toMatchObject({ cvTexPath: null, cvBuildHash: null, cvPdfHash: hash });
    expect(submitted(appId, p)).toMatchObject({ status: "applied", stored: ["evidence", "answers"] });

    expect(readFileSync(p.cv_pdf_target).equals(TWO_PAGES)).toBe(true);
    expect(readFileSync(path.join(cvDir(), "source.pdf")).equals(TWO_PAGES)).toBe(true);
    expect(showApp(fx.db, P, appId)).toMatchObject({ cv_tex: null, cv_pdf: p.cv_pdf_target, cv_pdf_hash: hash, cv_source: "pdf", cv_pages: 2 });
    const served = resolveApplicationFile(fx.db, P, String(appId), "cv.pdf");
    expect(served).toMatchObject({ name: "Ayse-Kaya-CV.pdf" });
    expect(sha256Hex(readFileSync(served!.path))).toBe(hash);
  });

  it("through the CLI, with a letter that is compared with the PDF", () => {
    fx.preflight({ checked_at: new Date().toISOString() });
    const appId = String(fx.posting({ now: new Date() }));
    const runId = String(fx.jat("run", "start", P, "--mode", "real").json.run_id);
    const p = fx.jat("app", "prepare", P, "--app", appId, "--run", runId);
    expect(p).toMatchObject({ status: 0, json: { cv_mode: "as_is", cv_pages: 2 } });
    const letter = path.join(String(p.json.folder), "cover.md");
    const args = ["app", "applying", P, "--app", appId, "--run", runId, "--site", "greenhouse"];
    writeFileSync(letter, "I built search in Kotlin and Kubernetes.");
    expect(fx.jat(...args)).toMatchObject({ status: 2, json: { code: "COVER_FABRICATION", errors: [{ token: "Kubernetes", kind: "tech" }] } });
    writeFileSync(letter, "I built AI-assisted search in Kotlin at Contoso Retail.");
    expect(fx.jat(...args)).toMatchObject({ status: 0, json: { status: "applying" } });
  }, SLOW);

  it("a dry run keeps the PDF too", async () => {
    const dry = fx.start("dry");
    const appId = fx.posting();
    const p = await prepare(appId, dry.run_id);
    markDryDone(fx.db, P, { appId, runId: dry.run_id, now: minutes(3) });
    expect(showApp(fx.db, P, appId)).toMatchObject({ status: "dry", cv_pdf: p.cv_pdf_target });
  });
});

describe("the owner uploads another CV in between", () => {
  it("before the submit: CV_PDF_STALE, and preparing again takes the new one", async () => {
    const run = fx.start("real");
    const appId = fx.posting();
    await prepare(appId, run.run_id);
    upload(OTHER);
    const refusal = await applying(appId, run.run_id).then(() => null, (e: unknown) => e as { code: string; message: string });
    expect(refusal).toMatchObject({ code: "CV_PDF_STALE", message: expect.stringContaining("run app prepare again") });
    expect(fx.app(appId).status).toBe("scored");

    const again = await prepare(appId, run.run_id); // no --force needed
    expect(again.already_prepared).toBe(true);
    expect(readFileSync(again.cv_pdf_target).equals(OTHER)).toBe(true);
    expect(await applying(appId, run.run_id)).toMatchObject({ status: "applying" });
  });

  it("after the click: the confirmation is still recorded, with the file that was sent", async () => {
    const run = fx.start("real");
    const appId = fx.posting();
    const p = await prepare(appId, run.run_id);
    await applying(appId, run.run_id);
    upload(OTHER);
    expect(submitted(appId, p)).toMatchObject({ status: "applied" });
    expect(readFileSync(p.cv_pdf_target).equals(TWO_PAGES)).toBe(true);
  });

  it("a changed copy in the folder is refused before and after the click", async () => {
    const run = fx.start("real");
    const appId = fx.posting();
    const p = await prepare(appId, run.run_id);
    writeFileSync(p.cv_pdf_target, OTHER);
    await expect(applying(appId, run.run_id)).rejects.toEqual(code("CV_PDF_STALE"));
    writeFileSync(p.cv_pdf_target, TWO_PAGES);
    await applying(appId, run.run_id);
    writeFileSync(p.cv_pdf_target, OTHER);
    expect(refusalOf(() => submitted(appId, p)).code).toBe("CV_PDF_STALE");
    writeFileSync(p.cv_pdf_target, TWO_PAGES);
    expect(submitted(appId, p)).toMatchObject({ status: "applied" });
  });
});

describe("a CV that cannot be sent stops the preparation", () => {
  it.each([
    ["CV_TOO_MANY_PAGES", makePdf([LINES, ["2"], ["3"]])],
    ["CV_TEXT_UNREADABLE", makePdf([["scan"]])],
    ["CV_NOT_PDF", Buffer.from("%PDF-1.7\nbroken")],
  ])("%s", async (expected, pdf) => {
    const run = fx.start("real");
    const appId = fx.posting();
    upload(pdf);
    await expect(prepare(appId, run.run_id)).rejects.toEqual(code(expected));
    expect(fx.app(appId).folder).toBeNull();
  });

  it("no CV at all", async () => {
    const run = fx.start("real");
    const appId = fx.posting();
    rmSync(path.join(cvDir(), "source.pdf"));
    await expect(prepare(appId, run.run_id)).rejects.toEqual(code("CV_MISSING"));
  });
});

describe("a .tex as the owner's CV", () => {
  it("its one build is what is sent; an edit after that is not sent by accident", async () => {
    const run = fx.start("real");
    const appId = fx.posting();
    rmSync(path.join(cvDir(), "source.pdf"));
    writeFileSync(path.join(cvDir(), "main.tex"), TEX);
    const built = makePdf([LINES]);
    const tectonic = fakeTectonic(fx.root, built);
    expect((await checkOwnerCv(fx.db, P, { maxPages: 2, build: { tectonic } })).problem).toBeNull();

    const p = await prepare(appId, run.run_id);
    expect(p).toMatchObject({ cv_mode: "as_is", cv_source: "tex", cv_pages: 1, cv_tex: null });
    expect(readFileSync(p.cv_pdf_target).equals(built)).toBe(true);
    writeFileSync(p.cover_path, "I build services in Java.");
    writeFileSync(path.join(cvDir(), "main.tex"), TEX.replace("Java", "Kotlin"));
    await expect(applying(appId, run.run_id)).rejects.toEqual(code("CV_PDF_STALE"));
    writeFileSync(path.join(cvDir(), "main.tex"), TEX);
    expect(await applying(appId, run.run_id)).toMatchObject({ status: "applying" });
  });
});

describe("changing the setting between preparing and sending", () => {
  it("a CV prepared under the other setting is never sent", async () => {
    const run = fx.start("real");
    const asIs = fx.posting();
    await prepare(asIs, run.run_id);
    await fx.setProfile({ path: "cv.mode", value: "tailored" });
    expect(() => fx.applying(asIs, run.run_id)).toThrow(code("CV_MISSING"));

    writeFileSync(path.join(cvDir(), "main.tex"), TEX);
    const tailored = fx.posting();
    const p = fx.ready(tailored, run.run_id);
    expect(p).toMatchObject({ cv_mode: "tailored", cv_source: null, cv_pages: null, cv_pdf_target: path.join(p.folder, "cv.pdf") });
    await fx.setProfile({ path: "cv.mode", value: "as_is" });
    await expect(applying(tailored, run.run_id)).rejects.toEqual(code("CV_PDF_STALE"));
  });
});

describe("the name the employer sees", () => {
  it.each([
    ["Ayşe Kaya", "Ayse-Kaya-CV.pdf"],
    ["  Çağrı  Işık-Öz ", "Cagri-Isik-Oz-CV.pdf"],
    ["İrem O'Neil Jr.", "Irem-O-Neil-Jr-CV.pdf"],
    ["Łukasz Strauß", "Lukasz-Strauss-CV.pdf"],
    ["../../etc/passwd", "etc-passwd-CV.pdf"],
    ["Мария Иванова", "cv.pdf"],
    ["", "cv.pdf"],
  ])("%j → %s", (name, file) => {
    expect(employerFileName(name)).toBe(file);
  });
});

it("importing is what makes a PDF the owner's CV", async () => {
  // The other tests place the file directly; this is the real way in.
  await createProfile("ayse");
  const r = await importCv("ayse", { name: "CV.pdf", bytes: TWO_PAGES }, { db: fx.db });
  expect(r).toMatchObject({ ok: true, kind: "pdf", mode: "as_is", pages: 2, problem: null });
  const stored = path.join(fx.profilesDir, "ayse", "cv", "source.pdf");
  expect(existsSync(stored) && readFileSync(stored).equals(TWO_PAGES)).toBe(true);
});
