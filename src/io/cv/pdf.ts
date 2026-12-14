import { inflateSync } from "node:zlib";

/**
 * Minimal PDF page counter, enough for what tectonic (xdvipdfmx) writes: PDF 1.5 with most
 * dictionaries packed into compressed object streams. No dependency.
 *
 * Counts the `/Type /Page` objects in the file body plus inside every FlateDecode `/ObjStm`
 * stream. Content streams are never inflated, so text that happens to read "/Type /Page" on the
 * page cannot be counted. When no page object is found, falls back to the largest `/Count` of a
 * `/Type /Pages` node (the page tree root holds the total).
 */

const PAGE_RE = /\/Type\s*\/Page(?![A-Za-z0-9])/g;
// Both keys inside one dictionary (no ">" between them), in either order.
const PAGES_COUNT_RE = /\/Type\s*\/Pages(?![A-Za-z0-9])[^>]*?\/Count\s+(\d+)|\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages(?![A-Za-z0-9])/g;
const OBJ_RE = /\d+\s+\d+\s+obj\b/g;

export class PdfParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PdfParseError";
  }
}

/** Decompressed text of every object stream (`/Type /ObjStm`, FlateDecode) in the file. */
function objectStreams(buf: Buffer, text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(OBJ_RE)) {
    const start = m.index + m[0].length;
    const streamAt = text.indexOf("stream", start);
    const endobjAt = text.indexOf("endobj", start);
    if (streamAt < 0 || (endobjAt >= 0 && endobjAt < streamAt)) continue;
    const dict = text.slice(start, streamAt);
    if (!/\/Type\s*\/ObjStm\b/.test(dict) || !/\/FlateDecode\b/.test(dict)) continue;

    let dataStart = streamAt + "stream".length;
    if (text[dataStart] === "\r") dataStart++;
    if (text[dataStart] === "\n") dataStart++;
    const length = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict);
    let dataEnd = length ? dataStart + Number(length[1]) : text.indexOf("endstream", dataStart);
    if (dataEnd < 0 || dataEnd > buf.length) dataEnd = text.indexOf("endstream", dataStart);
    if (dataEnd < 0) continue;
    try {
      out.push(inflateSync(buf.subarray(dataStart, dataEnd)).toString("latin1"));
    } catch {
      // a damaged stream: skip it, the fallback below may still answer
    }
  }
  return out;
}

/** Number of pages in a PDF. Throws PdfParseError when the bytes are not a PDF with pages. */
export function countPdfPages(buf: Buffer): number {
  const text = buf.toString("latin1");
  if (!text.startsWith("%PDF-")) throw new PdfParseError("not a PDF file");
  const bodies = [text, ...objectStreams(buf, text)];

  let pages = 0;
  for (const body of bodies) pages += body.match(PAGE_RE)?.length ?? 0;
  if (pages > 0) return pages;

  let max = 0;
  for (const body of bodies) {
    for (const m of body.matchAll(PAGES_COUNT_RE)) max = Math.max(max, Number(m[1] ?? m[2]));
  }
  if (max > 0) return max;
  throw new PdfParseError("no page objects found in the PDF");
}
