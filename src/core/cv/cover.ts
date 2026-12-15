import {
  type CompareOptions,
  type FabricationError,
  type FabricationWarning,
  compareSegments,
} from "@/core/cv/fabrication";
import { latexToSegments, markdownToSegments } from "@/core/cv/plaintext";
import { foldPdfText, pdfSegments } from "@/core/cv/source";

/**
 * Cover letter check (RULES §6.0, §6.2): the fabrication check against the owner's CV, at most ~200
 * words, and English. The company name and job title from the posting are passed in `allow`.
 */

export const COVER_MAX_WORDS = 200;
/** Share of Turkish-specific letters (ç ğ ı ö ş ü İ, either case) above which a text is not English. */
export const TURKISH_LETTER_RATIO = 0.02;

export type CoverProblemCode = "COVER_TOO_LONG" | "COVER_NOT_ENGLISH";

export interface CoverProblem {
  code: CoverProblemCode;
  message: string;
}

export interface CoverCheckResult {
  ok: boolean;
  words: number;
  errors: FabricationError[];
  warnings: FabricationWarning[];
  problems: CoverProblem[];
}

export function countWords(segments: string[]): number {
  return segments.join(" ").split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

export function turkishLetterRatio(text: string): number {
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  if (letters === 0) return 0;
  const turkish = text.match(/[çğıöşüÇĞİÖŞÜ]/g)?.length ?? 0;
  return turkish / letters;
}

/** The owner's CV as text: its LaTeX source, or the text lines of the PDF that is sent. */
export type CvText = string | { pdfLines: string[] };

/** `cover` is Markdown. */
export function checkCover(cover: string, master: CvText, opts: CompareOptions = {}): CoverCheckResult {
  const segments = markdownToSegments(cover);
  const fab =
    typeof master === "string"
      ? compareSegments(segments, latexToSegments(master), opts)
      : compareSegments(segments.map(foldPdfText), pdfSegments(master.pdfLines), { ...opts, allow: opts.allow?.map(foldPdfText) });
  const words = countWords(segments);
  const problems: CoverProblem[] = [];

  if (words > COVER_MAX_WORDS) {
    problems.push({ code: "COVER_TOO_LONG", message: `the cover letter has ${words} words; the limit is ${COVER_MAX_WORDS}` });
  }
  const ratio = turkishLetterRatio(segments.join(" "));
  if (ratio > TURKISH_LETTER_RATIO) {
    problems.push({
      code: "COVER_NOT_ENGLISH",
      message: `the cover letter does not look English (${(ratio * 100).toFixed(1)}% Turkish-specific letters); write it in English`,
    });
  }
  return {
    ok: fab.ok && problems.length === 0,
    words,
    errors: fab.errors,
    warnings: fab.warnings,
    problems,
  };
}
