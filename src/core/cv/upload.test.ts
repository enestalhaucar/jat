import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_CV_BYTES, adaptForTectonic, checkCvFile } from "@/core/cv/upload";

const bytes = (s: string) => new TextEncoder().encode(s);
const DOC = "\\documentclass{article}\n\\begin{document}\nDeniz Arslan\n\\end{document}\n";
const code = (name: string, content: Uint8Array) => {
  const r = checkCvFile(name, content);
  return r.ok ? r.kind : r.code;
};

describe("checkCvFile", () => {
  it("accepts a LaTeX document and a PDF, whatever the case of the extension", () => {
    expect(checkCvFile("cv.tex", bytes(DOC))).toEqual({ ok: true, kind: "tex", text: DOC });
    expect(code("CV.TEX", bytes(DOC))).toBe("tex");
    expect(code("Deniz CV.pdf", bytes("%PDF-1.7\n…"))).toBe("pdf");
    expect(code("main.tex", readFileSync(path.resolve("profiles/example/cv/main.tex")))).toBe("tex");
  });

  it("allows comments, a BOM and setup commands before \\documentclass", () => {
    expect(code("cv.tex", bytes(`\uFEFF% !TEX program = pdflatex\n\n\\PassOptionsToPackage{x}{y}\n${DOC}`))).toBe("tex");
  });

  it.each([
    ["a fake PDF", "cv.pdf", "just text", "CV_NOT_PDF"],
    ["HTML named .pdf", "cv.pdf", "<html>%PDF-1.7</html>", "CV_NOT_PDF"],
    ["a PDF named .tex", "cv.tex", "%PDF-1.7\n", "CV_NOT_TEX"],
    ["HTML disguised as .tex", "cv.tex", `<!doctype html><script>x</script><pre>${DOC}</pre>`, "CV_NOT_TEX"],
    ["HTML behind a LaTeX comment", "cv.tex", `% cv\n<html>${DOC}</html>`, "CV_NOT_TEX"],
    ["RTF", "cv.tex", `{\\rtf1 ${DOC}}`, "CV_NOT_TEX"],
    ["plain text", "cv.tex", "Deniz Arslan, developer", "CV_NOT_TEX"],
    ["a document that is all comment", "cv.tex", DOC.replace(/^/gm, "% "), "CV_NOT_TEX"],
    ["a fragment without a body", "cv.tex", "\\documentclass{article}\n\\section{x}", "CV_NOT_TEX"],
    ["binary data in a document", "cv.tex", DOC.replace("Arslan", "\0"), "CV_NOT_TEX"],
    ["a Word file", "cv.docx", "PK", "CV_FILE_TYPE"],
    ["no extension", "cv", DOC, "CV_FILE_TYPE"],
    ["a double extension", "cv.tex.exe", DOC, "CV_FILE_TYPE"],
    ["an empty file", "cv.tex", "", "CV_FILE_EMPTY"],
  ])("refuses %s", (_, name, content, expected) => {
    expect(code(name, bytes(content))).toBe(expected);
  });

  it("refuses more than 5 MB before looking inside, and text that is not UTF-8", () => {
    expect(MAX_CV_BYTES).toBe(5 * 1024 * 1024);
    const big = new Uint8Array(MAX_CV_BYTES + 1);
    big.set(bytes("%PDF-"));
    expect(code("cv.pdf", big)).toBe("CV_FILE_TOO_BIG");
    expect(code("cv.pdf", big.subarray(0, MAX_CV_BYTES))).toBe("pdf");
    expect(code("cv.tex", Buffer.from(DOC.replace("Arslan", "Arslan\xfd"), "latin1"))).toBe("CV_NOT_UTF8");
  });
});

describe("adaptForTectonic", () => {
  it("comments out exactly the pdfTeX-only lines of Jake's Resume", () => {
    const stock = "\\usepackage{tabularx}\n\\input{glyphtounicode}\r\n\n% ATS\n  \\pdfgentounicode=1 % on\n\\begin{document}\nx\\input{other}\n";
    expect(adaptForTectonic(stock)).toEqual({
      commentedOut: 2,
      text: "\\usepackage{tabularx}\n% JAT (pdfTeX-only): \\input{glyphtounicode}\r\n\n% ATS\n% JAT (pdfTeX-only): \\pdfgentounicode=1 % on\n\\begin{document}\nx\\input{other}\n",
    });
  });

  it("leaves other documents byte for byte, and does not comment twice", () => {
    const own = readFileSync(path.resolve("profiles/example/cv/main.tex"), "utf8");
    expect(adaptForTectonic(own)).toEqual({ text: own, commentedOut: 0 });
    const once = adaptForTectonic("\\input{glyphtounicode}\n").text;
    expect(adaptForTectonic(once)).toEqual({ text: once, commentedOut: 0 });
  });
});
