import { copyFileSync, existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cvBuild } from "@/cli/commands/cv";
import { type CliFixture, cliFixture, P } from "@/cli/testing";
import { sha256Hex } from "@/io/cv/build";
import { recordCvBuild } from "@/io/cv/record";

/** The uploaded PDF is the build that was checked (RULES §6.1). */

const code = (c: string) => expect.objectContaining({ code: c });

let fx: CliFixture;
beforeEach(() => {
  fx = cliFixture();
  fx.preflight();
});
afterEach(() => fx.cleanup());

describe("the uploaded PDF is the build that was checked", () => {
  it("cv build refuses another folder as --out", async () => {
    const run = fx.start("real");
    const [a, b] = [fx.prepare(fx.posting(), run.run_id), fx.prepare(fx.posting(), run.run_id)];
    await expect(cvBuild(P, { tex: b.cv_tex, out: a.cv_pdf_target }, { db: fx.db })).rejects.toMatchObject({ code: "PATH_NOT_ALLOWED" });
    expect(existsSync(a.cv_pdf_target)).toBe(false);
  });

  it("applying and submitted compare the PDF on disk with the build", () => {
    const run = fx.start("real");
    const appId = fx.posting();
    const p = fx.ready(appId, run.run_id);
    const built = readFileSync(p.cv_pdf_target);
    writeFileSync(p.cv_pdf_target, "%PDF-1.5 another CV");
    expect(() => fx.applying(appId, run.run_id)).toThrow(code("CV_PDF_STALE"));
    expect(fx.app(appId).status).toBe("scored");
    writeFileSync(p.cv_pdf_target, built);
    fx.applying(appId, run.run_id);
    writeFileSync(p.cv_pdf_target, "%PDF-1.5 another CV");
    expect(() => fx.submitted(appId, p)).toThrow(code("CV_PDF_STALE"));
    writeFileSync(p.cv_pdf_target, built);
    expect(fx.submitted(appId, p)).toMatchObject({ status: "applied" });
  });

  it("a second .tex in the same folder cannot replace the PDF", () => {
    const run = fx.start("real");
    const appId = fx.posting();
    const p = fx.ready(appId, run.run_id);
    const other = path.join(p.folder, "other.tex");
    copyFileSync(p.cv_tex, other);
    const bytes = "%PDF-1.5 built from other.tex";
    writeFileSync(p.cv_pdf_target, bytes);
    recordCvBuild(fx.db, P, { tex: other, hash: sha256Hex("other"), pages: 1, pdf: realpathSync(p.cv_pdf_target), pdf_hash: sha256Hex(bytes) });
    expect(() => fx.applying(appId, run.run_id)).toThrow(code("CV_PDF_STALE"));
  });
});
