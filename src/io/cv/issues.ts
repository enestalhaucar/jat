import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { compareWithSource } from "@/core/cv/source";
import type { CvKind } from "@/core/cv/upload";
import { installHint } from "@/core/install-hints";
import type { PreflightIssue } from "@/core/profile/preflight";
import type { CvBuildFailure } from "@/io/cv/build";
import { type SourcePdf, hasReadableText } from "@/io/cv/source-pdf";
import { jatRoot, profileDir } from "@/io/paths";
import { existingProfileDir } from "@/io/profile/names";

/** The owner's two CV files, and what can be wrong with them in Turkish (preflight, dashboard). */

export const CV_FILE = "cv/main.tex";
export const CV_PDF_FILE = "cv/source.pdf";
/** File names inside profiles/<name>/cv. */
export const CV_TARGETS: Record<CvKind, string> = { tex: "main.tex", pdf: "source.pdf" };

/** Written by /jat-setup from the owner's CV; imported from here it does not become the CV that is sent. */
export const CV_DRAFT = "draft.tex";

const EXAMPLE_PROFILE = "example";
const MAX_LOG_CHARS = 300;
/** A PDF with nearly every word of the example CV is the example CV. */
const EXAMPLE_COVERAGE = 0.9;

export function cvDir(profile: string): string {
  return path.join(existingProfileDir(profile), "cv");
}

export function masterCvPath(profile: string): string {
  return path.join(cvDir(profile), CV_TARGETS.tex);
}

const squashed = (text: string) => text.replace(/\s+/g, " ").trim();

function exampleCvs(): string[] {
  return [profileDir(EXAMPLE_PROFILE), path.join(jatRoot(), "profiles", EXAMPLE_PROFILE)]
    .map((dir) => path.join(dir, "cv", "main.tex"))
    .filter((file) => existsSync(/*turbopackIgnore: true*/ file))
    .map((file) => readFileSync(/*turbopackIgnore: true*/ file, "utf8"));
}

/** True for the CV of the invented person in profiles/example, whitespace differences aside. */
export function isExampleCvText(tex: string): boolean {
  return exampleCvs().some((example) => squashed(example) === squashed(tex));
}

/** The same CV, compiled. */
function isExamplePdf(pdf: SourcePdf): boolean {
  return exampleCvs().some((example) => compareWithSource(example, pdf).coverage >= EXAMPLE_COVERAGE);
}

/** True while the profile still has the CV it was copied with; the example profile itself may have it. */
export function isExampleCv(profile: string, tex: string): boolean {
  return profile !== EXAMPLE_PROFILE && isExampleCvText(tex);
}

export const CV_IS_EXAMPLE: PreflightIssue = {
  code: "CV_IS_EXAMPLE",
  file: CV_FILE,
  path: "",
  message_tr: `${CV_FILE} hâlâ örnek CV. Kendi İngilizce CV'ni koy.`,
};

function lastLogLines(log: string[] | undefined): string {
  const text = (log ?? []).slice(-5).join(" | ");
  return text.length > MAX_LOG_CHARS ? `…${text.slice(-MAX_LOG_CHARS)}` : text;
}

export function tooManyPages(file: string, pages: number, maxPages: number): PreflightIssue {
  return {
    code: "CV_TOO_MANY_PAGES",
    file,
    path: "",
    message_tr: `CV ${pages} sayfa, sınır ${maxPages} (${file}). Kısalt ya da Ayarlar > CV'den sayfa sınırını değiştir.`,
  };
}

export function cvMissing(file: string): PreflightIssue {
  return {
    code: "CV_MISSING",
    file,
    path: "",
    message_tr: `CV yok (${file}). Dashboard'daki CV kartından yükle ya da /jat-setup'a dosyanın yerini söyle.`,
  };
}

export function cvIssue(failure: CvBuildFailure, maxPages: number): PreflightIssue {
  const base = { code: failure.code, file: CV_FILE, path: "" };
  switch (failure.code) {
    case "CV_MISSING":
      return cvMissing(CV_FILE);
    case "CV_BUILD_TIMEOUT":
      return {
        ...base,
        message_tr: `${CV_FILE} zamanında derlenemedi (zaman aşımı). Önce "pnpm -s jat doctor --warm" çalıştır, sonra tekrar dene.`,
      };
    case "CV_TOO_MANY_PAGES":
      return tooManyPages(CV_FILE, failure.pages ?? 0, maxPages);
    case "CV_BUILD_FAILED": {
      if (failure.tool_missing) return { ...base, message_tr: `${CV_FILE} derlenemedi: tectonic bulunamadı. ${installHint("tectonic")}` };
      const log = lastLogLines(failure.log);
      return { ...base, message_tr: `${CV_FILE} derlenemedi: ${failure.message}.${log ? ` Son satırlar: ${log}` : ""}` };
    }
  }
}

const unreadable: PreflightIssue = {
  code: "CV_TEXT_UNREADABLE",
  file: CV_PDF_FILE,
  path: "",
  message_tr: `${CV_PDF_FILE} içinde okunabilir yazı yok (taranmış olabilir). Ön yazı CV'nle karşılaştırılamaz, işverenin sistemi de okuyamaz. Yazısı seçilebilen bir PDF yükle.`,
};

/** What makes an uploaded PDF unusable as the CV that is sent; null: fine. */
export function pdfProblem(pdf: SourcePdf, maxPages: number): PreflightIssue | null {
  if (!hasReadableText(pdf)) return unreadable;
  if (isExamplePdf(pdf)) return { ...CV_IS_EXAMPLE, file: CV_PDF_FILE, message_tr: `${CV_PDF_FILE} JAT'ın örnek CV'si. Kendi CV'ni yükle.` };
  if (pdf.pages > maxPages) return tooManyPages(CV_PDF_FILE, pdf.pages, maxPages);
  return null;
}
