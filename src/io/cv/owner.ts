import { readFileSync } from "node:fs";
import path from "node:path";
import type { CvText } from "@/core/cv/cover";
import type { CvKind } from "@/core/cv/upload";
import type { PreflightIssue } from "@/core/profile/preflight";
import { type BuildCvOptions, sha256Hex } from "@/io/cv/build";
import { CV_FILE, CV_IS_EXAMPLE, CV_PDF_FILE, CV_TARGETS, cvDir, cvMissing, isExampleCv, masterCvPath, pdfProblem } from "@/io/cv/issues";
import { activeCvSource, buildMasterCv, buildProblem, currentBuild, previewPath } from "@/io/cv/master";
import { PdfReadError, type SourcePdf, readSourcePdf } from "@/io/cv/source-pdf";
import type { Db } from "@/io/db/repo";

/**
 * The CV that goes out unchanged (RULES §6.0, `cv.mode: as_is`): the PDF the owner uploaded, or the
 * compiled cv/main.tex when a .tex was uploaded last. The bytes are read here once and are never
 * altered; preflight, `app prepare`, `app applying` and the dashboard all ask this one function.
 */

export interface OwnerCv {
  source: CvKind;
  /** The PDF, byte for byte. */
  bytes: Buffer;
  /** sha256 (hex) of `bytes`. */
  hash: string;
  pages: number;
  /** What a cover letter is compared with. */
  text: CvText;
}

export interface OwnerCvCheck {
  /** null: no CV at all. */
  source: CvKind | null;
  pages: number | null;
  problem: PreflightIssue | null;
  /** Build log, when a .tex does not compile. */
  log: string[];
  /** Only without a problem. */
  cv: OwnerCv | null;
}

export interface OwnerCvOptions {
  maxPages: number;
  /** How to compile a .tex that has no current build; null: do not compile, report CV_NOT_BUILT. */
  build: Pick<BuildCvOptions, "tectonic" | "timeoutMs"> | null;
}

export const CV_NOT_BUILT: PreflightIssue = {
  code: "CV_NOT_BUILT",
  file: CV_FILE,
  path: "",
  message_tr: `${CV_FILE} değişmiş, son hâli henüz derlenmedi. Dashboard'daki CV kartından derle ya da ön kontrolü çalıştır.`,
};

async function checkPdf(profile: string, maxPages: number): Promise<OwnerCvCheck> {
  const bytes = readFileSync(path.join(cvDir(profile), CV_TARGETS.pdf));
  let pdf: SourcePdf;
  try {
    pdf = await readSourcePdf(bytes);
  } catch (err) {
    if (!(err instanceof PdfReadError)) throw err;
    return { source: "pdf", pages: null, problem: { code: err.code, file: CV_PDF_FILE, path: "", message_tr: err.message_tr }, log: [], cv: null };
  }
  const problem = pdfProblem(pdf, maxPages);
  const cv: OwnerCv | null = problem ? null : { source: "pdf", bytes, hash: sha256Hex(bytes), pages: pdf.pages, text: { pdfLines: pdf.lines } };
  return { source: "pdf", pages: pdf.pages, problem, log: [], cv };
}

async function checkTex(db: Db, profile: string, opts: OwnerCvOptions): Promise<OwnerCvCheck> {
  const tex = readFileSync(masterCvPath(profile), "utf8");
  const failed = (problem: PreflightIssue, pages: number | null = null, log: string[] = []): OwnerCvCheck => ({ source: "tex", pages, problem, log, cv: null });
  if (isExampleCv(profile, tex)) return failed(CV_IS_EXAMPLE);

  // A build that is still current is used again: compiling the same source gives other bytes.
  let build = currentBuild(db, profile);
  if (!build) {
    if (!opts.build) return failed(CV_NOT_BUILT);
    build = await buildMasterCv(profile, { db, build: opts.build });
  }
  const problem = buildProblem(build, opts.maxPages);
  if (problem) return failed(problem, build.pages, build.log);
  const bytes = readFileSync(previewPath(profile));
  return {
    source: "tex",
    pages: build.pages,
    problem: null,
    log: [],
    cv: { source: "tex", bytes, hash: sha256Hex(bytes), pages: build.pages!, text: tex },
  };
}

export async function checkOwnerCv(db: Db, profile: string, opts: OwnerCvOptions): Promise<OwnerCvCheck> {
  const source = activeCvSource(profile);
  if (source === null) return { source, pages: null, problem: cvMissing("cv/"), log: [], cv: null };
  return source === "pdf" ? checkPdf(profile, opts.maxPages) : checkTex(db, profile, opts);
}

/** The text of the CV that is sent, or the reason a letter cannot be checked against it. */
export async function ownerCvText(profile: string): Promise<{ ok: true; text: CvText } | { ok: false; problem: PreflightIssue }> {
  const source = activeCvSource(profile);
  if (source === null) return { ok: false, problem: cvMissing("cv/") };
  if (source === "tex") return { ok: true, text: readFileSync(masterCvPath(profile), "utf8") };
  const r = await checkPdf(profile, Number.MAX_SAFE_INTEGER);
  return r.cv ? { ok: true, text: r.cv.text } : { ok: false, problem: r.problem! };
}

const NOT_FOLDED: Record<string, string> = { ı: "i", ß: "ss", ø: "o", Ø: "O", ł: "l", Ł: "L", đ: "d", Đ: "D", æ: "ae", Æ: "Ae" };
const MAX_NAME = 60;

/**
 * The name the employer sees: "Ayşe Kaya" → "Ayse-Kaya-CV.pdf". ASCII letters, digits and "-" only,
 * so it can never carry a path; a name that would lose letters falls back to "cv.pdf".
 */
export function employerFileName(name: string): string {
  const ascii = name
    .replace(/[ıßøØłŁđĐæÆ]/g, (c) => NOT_FOLDED[c]!)
    .normalize("NFKD")
    .replace(/\p{M}/gu, "");
  const slug = ascii
    .replace(/[^A-Za-z0-9]+/g, "-")
    .slice(0, MAX_NAME)
    .replace(/^-+|-+$/g, "");
  return slug === "" || /[^\P{L}A-Za-z]/u.test(ascii) ? "cv.pdf" : `${slug}-CV.pdf`;
}
