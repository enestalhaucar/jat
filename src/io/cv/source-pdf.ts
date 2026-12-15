/**
 * Text of the owner's PDF CV (cv/source.pdf), read with unpdf (pdf.js without dependencies). Only
 * the text layer: a scanned page has none, and there is no OCR.
 */

export const MAX_SOURCE_PAGES = 20;

export type PdfReadCode = "CV_NOT_PDF" | "CV_PDF_LOCKED" | "CV_PDF_TOO_LONG";

export class PdfReadError extends Error {
  constructor(
    readonly code: PdfReadCode,
    readonly message_tr: string,
  ) {
    super(message_tr);
    this.name = "PdfReadError";
  }
}

export interface SourcePdf {
  pages: number;
  /** One entry per text line, in reading order as the PDF stores it. */
  lines: string[];
  /** Targets of clickable links, which need not be visible in the text. */
  links: string[];
}

export async function readSourcePdf(bytes: Uint8Array): Promise<SourcePdf> {
  // Loaded on demand: every CLI command would pay for pdf.js otherwise.
  const { extractLinks, extractText, getDocumentProxy } = await import("unpdf");
  let doc;
  try {
    // A copy: pdf.js takes the buffer over. verbosity 0: its warnings would land in the CLI's JSON.
    doc = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
  } catch (err) {
    if (err instanceof Error && err.name === "PasswordException") {
      throw new PdfReadError("CV_PDF_LOCKED", "PDF şifreli. Şifresiz bir kopyasını yükle.");
    }
    throw new PdfReadError("CV_NOT_PDF", "PDF okunamadı: dosya bozuk görünüyor.");
  }
  try {
    if (doc.numPages > MAX_SOURCE_PAGES) {
      throw new PdfReadError("CV_PDF_TOO_LONG", `PDF ${doc.numPages} sayfa. En fazla ${MAX_SOURCE_PAGES} sayfalık bir CV yükle.`);
    }
    const { text } = await extractText(doc, { mergePages: false });
    const { links } = await extractLinks(doc);
    return {
      pages: doc.numPages,
      lines: text.flatMap((page) => page.split(/\r?\n/)).map((l) => l.trim()).filter((l) => l !== ""),
      links: links.flat(),
    };
  } catch (err) {
    if (err instanceof PdfReadError) throw err;
    throw new PdfReadError("CV_NOT_PDF", "PDF okunamadı: dosya bozuk görünüyor.");
  } finally {
    await doc.loadingTask.destroy();
  }
}

const MIN_WORDS = 30;

/** False for a scan or a PDF whose fonts hide their letters: nothing to compare with. */
export function hasReadableText(pdf: SourcePdf): boolean {
  return (pdf.lines.join(" ").match(/\p{L}{3,}/gu)?.length ?? 0) >= MIN_WORDS;
}
