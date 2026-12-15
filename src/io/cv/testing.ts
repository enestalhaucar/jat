import { chmodSync, writeFileSync } from "node:fs";
import path from "node:path";

/** Test helpers: small real PDFs and a compiler that is not tectonic. */

const escape = (s: string) => s.replace(/[\\()]/g, "\\$&");

/** A valid PDF with one text line per string; `pages` gives the lines of each page. */
export function makePdf(pages: string[][]): Buffer {
  const objects: string[] = [];
  const add = (body: string) => objects.push(body);
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ");
  add("<< /Type /Catalog /Pages 2 0 R >>");
  add(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  for (const [i, lines] of pages.entries()) {
    const content = `BT /F1 10 Tf 14 TL 40 780 Td ${lines.map((l) => `(${escape(l)}) Tj T*`).join(" ")} ET`;
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`);
    add(`<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`);
  }
  let out = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

/** An executable that behaves like tectonic: writes `pdf` as cv.pdf, or fails with a log line. */
export function fakeTectonic(dir: string, pdf: Buffer | null, name = "fake-tectonic"): string {
  const bin = path.join(dir, name);
  if (pdf) writeFileSync(`${bin}.pdf`, pdf);
  writeFileSync(bin, pdf ? `#!/bin/sh\ncp '${bin}.pdf' cv.pdf\n` : "#!/bin/sh\necho '! Undefined control sequence.'\nexit 1\n");
  chmodSync(bin, 0o755);
  return bin;
}
