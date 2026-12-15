import { stripComments } from "@/core/cv/plaintext";

/**
 * What the owner may hand over as their CV (RULES §2): a LaTeX source or a PDF, judged by content
 * and not only by the file name. Pure; messages are Turkish because the dashboard shows them.
 */

export const MAX_CV_BYTES = 5 * 1024 * 1024;

export type CvKind = "tex" | "pdf";

export type CvRejectCode =
  | "CV_FILE_EMPTY"
  | "CV_FILE_TOO_BIG"
  | "CV_FILE_TYPE"
  | "CV_NOT_PDF"
  | "CV_NOT_TEX"
  | "CV_NOT_UTF8";

export interface CvRejection {
  ok: false;
  code: CvRejectCode;
  message_tr: string;
}

export type CvFileCheck = { ok: true; kind: "pdf" } | { ok: true; kind: "tex"; text: string } | CvRejection;

const reject = (code: CvRejectCode, message_tr: string): CvRejection => ({ ok: false, code, message_tr });

export const tooBig = () => reject("CV_FILE_TOO_BIG", `Dosya çok büyük. En fazla ${MAX_CV_BYTES / 1024 / 1024} MB olabilir.`);

function startsWithAscii(bytes: Uint8Array, text: string): boolean {
  return bytes.length >= text.length && [...text].every((c, i) => bytes[i] === c.charCodeAt(0));
}

function decodeUtf8(bytes: Uint8Array): string | undefined {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes); // also drops a BOM
  } catch {
    return undefined;
  }
}

/** A whole LaTeX document: code first (not HTML or RTF around it), one \documentclass and a body. */
function looksLikeLatexDocument(text: string): boolean {
  const code = stripComments(text).trimStart();
  return (
    code.startsWith("\\") &&
    !code.includes("\0") &&
    /\\documentclass\b/.test(code) &&
    /\\begin\s*\{document\}/.test(code) &&
    /\\end\s*\{document\}/.test(code)
  );
}

export function checkCvFile(filename: string, bytes: Uint8Array): CvFileCheck {
  if (bytes.length === 0) return reject("CV_FILE_EMPTY", "Dosya boş ya da seçilmedi.");
  if (bytes.length > MAX_CV_BYTES) return tooBig();
  const extension = /\.([a-z0-9]+)$/i.exec(filename)?.[1]?.toLowerCase();
  const isPdf = startsWithAscii(bytes, "%PDF-");

  if (extension === "pdf") {
    return isPdf ? { ok: true, kind: "pdf" } : reject("CV_NOT_PDF", "Bu dosyanın adı .pdf ama içeriği PDF değil.");
  }
  if (extension === "tex") {
    if (isPdf) return reject("CV_NOT_TEX", "Bu dosyanın adı .tex ama içeriği PDF. Adını .pdf yapıp yeniden yükle.");
    const text = decodeUtf8(bytes);
    if (text === undefined) return reject("CV_NOT_UTF8", "Dosya UTF-8 değil. Düzenleyicinde UTF-8 olarak kaydedip yeniden yükle.");
    if (!looksLikeLatexDocument(text)) {
      return reject(
        "CV_NOT_TEX",
        "Bu bir LaTeX belgesi gibi görünmüyor: \\documentclass ile başlamalı, \\begin{document} ve \\end{document} içermeli.",
      );
    }
    return { ok: true, kind: "tex", text };
  }
  return reject("CV_FILE_TYPE", "Yalnızca .tex veya .pdf yüklenebilir.");
}

const PDFTEX_ONLY_LINE = /^(?:\s*\\input\s*\{?glyphtounicode(?:\.tex)?\}?|\s*\\pdfgentounicode\s*=?\s*\d)+\s*(?:%.*)?$/;

/**
 * The stock Jake's Resume has two pdfTeX-only lines (\input{glyphtounicode}, \pdfgentounicode=1)
 * that stop tectonic (XeTeX), which writes Unicode text without them. They are commented out so
 * the most common CV template builds as it comes from Overleaf; nothing else is touched.
 */
export function adaptForTectonic(tex: string): { text: string; commentedOut: number } {
  let commentedOut = 0;
  const text = tex
    .split("\n")
    .map((line) => {
      if (!PDFTEX_ONLY_LINE.test(line.replace(/\r$/, ""))) return line;
      commentedOut++;
      return `% JAT (pdfTeX-only): ${line.trimStart()}`;
    })
    .join("\n");
  return { text, commentedOut };
}
