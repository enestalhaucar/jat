import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildCv, sha256Hex } from "@/io/cv/build";
import { PdfParseError, countPdfPages } from "@/io/cv/pdf";

const EXAMPLE_CV_DIR = path.resolve("profiles/example/cv");
const EXAMPLE_CV = path.join(EXAMPLE_CV_DIR, "main.tex");
const FIXTURES = path.resolve("src/io/cv/__fixtures__");
const HAS_TECTONIC = spawnSync("tectonic", ["--version"], { encoding: "utf8" }).status === 0;
const SLOW = 60_000;

if (!HAS_TECTONIC) console.warn("[cv build tests] tectonic is not on PATH: compile tests are skipped");

let tmp: string;
let previousTmpdir: string | undefined;
beforeEach(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "jat-cv-test-"));
  // buildCv's temp dirs land here, so the test can see they are removed.
  previousTmpdir = process.env.TMPDIR;
  process.env.TMPDIR = path.join(tmp, "os-tmp");
  mkdirSync(process.env.TMPDIR, { recursive: true });
});
afterEach(() => {
  if (previousTmpdir === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = previousTmpdir;
  rmSync(tmp, { recursive: true, force: true });
});

const leftovers = () => readdirSync(path.join(tmp, "os-tmp"));
const pdfsIn = (dir: string) => readdirSync(dir).filter((f) => f.endsWith(".pdf"));

describe.skipIf(!HAS_TECTONIC)("buildCv with tectonic", () => {
  it(
    "compiles the example CV to exactly one page, copies the PDF and leaves nothing behind",
    async () => {
      const out = path.join(tmp, "app", "cv.pdf");
      const r = await buildCv(EXAMPLE_CV, { out, maxPages: 1 });
      expect(r).toEqual({ ok: true, pages: 1, hash: sha256Hex(readFileSync(EXAMPLE_CV)), pdf: out, pdf_hash: sha256Hex(readFileSync(out)) });
      expect(readFileSync(out).subarray(0, 5).toString()).toBe("%PDF-");
      expect(countPdfPages(readFileSync(out))).toBe(1);
      expect(pdfsIn(EXAMPLE_CV_DIR)).toEqual([]);
      expect(leftovers()).toEqual([]);
    },
    SLOW,
  );

  it(
    "without a destination returns pdf: null",
    async () => {
      const r = await buildCv(EXAMPLE_CV, { maxPages: 1 });
      expect(r).toMatchObject({ ok: true, pages: 1, pdf: null });
      expect(pdfsIn(EXAMPLE_CV_DIR)).toEqual([]);
    },
    SLOW,
  );

  it(
    "a two-page CV with a limit of one fails with CV_TOO_MANY_PAGES and is not copied",
    async () => {
      const out = path.join(tmp, "cv.pdf");
      const r = await buildCv(path.join(FIXTURES, "two-page.tex"), { out, maxPages: 1 });
      expect(r).toMatchObject({ ok: false, code: "CV_TOO_MANY_PAGES", pages: 2 });
      expect(existsSync(out)).toBe(false);
      expect(pdfsIn(FIXTURES)).toEqual([]);
      expect(leftovers()).toEqual([]);
    },
    SLOW,
  );

  it(
    "maxPages raises the limit",
    async () => {
      const r = await buildCv(path.join(FIXTURES, "two-page.tex"), { maxPages: 2 });
      expect(r).toMatchObject({ ok: true, pages: 2 });
    },
    SLOW,
  );

  it(
    "a broken .tex fails with CV_BUILD_FAILED and the log tail",
    async () => {
      const r = await buildCv(path.join(FIXTURES, "broken.tex"), { maxPages: 1 });
      expect(r).toMatchObject({ ok: false, code: "CV_BUILD_FAILED" });
      if (r.ok) throw new Error("unreachable");
      expect(r.log!.length).toBeGreaterThan(0);
      expect(r.log!.length).toBeLessThanOrEqual(30);
      expect(r.log!.join("\n")).toMatch(/Undefined control sequence|thiscommanddoesnotexist/);
      expect(leftovers()).toEqual([]);
    },
    SLOW,
  );
});

describe("buildCv without tectonic", () => {
  it("a missing file is CV_MISSING", async () => {
    const r = await buildCv(path.join(tmp, "nope.tex"), { maxPages: 1 });
    expect(r).toMatchObject({ ok: false, code: "CV_MISSING" });
    expect(r).not.toHaveProperty("hash");
  });

  it("a hanging compiler is CV_BUILD_TIMEOUT with the doctor --warm hint", async () => {
    const fake = path.join(tmp, "fake-tectonic");
    writeFileSync(fake, "#!/bin/sh\necho warming up\nexec sleep 10\n");
    chmodSync(fake, 0o755);
    const tex = path.join(tmp, "cv.tex");
    writeFileSync(tex, "x");
    const started = Date.now();
    const r = await buildCv(tex, { tectonic: fake, timeoutMs: 300, maxPages: 1 });
    expect(Date.now() - started).toBeLessThan(4000);
    expect(r).toMatchObject({ ok: false, code: "CV_BUILD_TIMEOUT", hash: sha256Hex("x") });
    if (r.ok) throw new Error("unreachable");
    expect(r.message).toContain("pnpm -s jat doctor --warm");
    expect(leftovers()).toEqual([]);
  });

  it("a compiler that cannot start is CV_BUILD_FAILED", async () => {
    const tex = path.join(tmp, "cv.tex");
    writeFileSync(tex, "x");
    const r = await buildCv(tex, { tectonic: path.join(tmp, "no-such-binary"), maxPages: 1 });
    expect(r).toMatchObject({ ok: false, code: "CV_BUILD_FAILED" });
  });

  it("a compiler that exits 0 without a PDF is CV_BUILD_FAILED", async () => {
    const fake = path.join(tmp, "fake-tectonic");
    writeFileSync(fake, "#!/bin/sh\nexit 0\n");
    chmodSync(fake, 0o755);
    const tex = path.join(tmp, "cv.tex");
    writeFileSync(tex, "x");
    const r = await buildCv(tex, { tectonic: fake, maxPages: 1 });
    expect(r).toMatchObject({ ok: false, code: "CV_BUILD_FAILED", message: "tectonic produced no PDF" });
  });
});

describe("countPdfPages", () => {
  const plain = (n: number) =>
    Buffer.from(
      `%PDF-1.4\n1 0 obj << /Type /Pages /Kids [] /Count ${n} >> endobj\n` +
        Array.from({ length: n }, (_, i) => `${i + 2} 0 obj << /Type /Page /Parent 1 0 R >> endobj\n`).join("") +
        "%%EOF\n",
      "latin1",
    );

  it("counts plain page objects and ignores /Pages", () => {
    expect(countPdfPages(plain(1))).toBe(1);
    expect(countPdfPages(plain(3))).toBe(3);
    expect(countPdfPages(Buffer.from("%PDF-1.4\n2 0 obj <</Type/Page/Parent 1 0 R>> endobj", "latin1"))).toBe(1);
  });

  it("counts page objects inside compressed object streams, not in content streams", () => {
    const objstm = deflateSync(Buffer.from("3 0 4 40 << /Type /Page /Parent 1 0 R >> << /Type /Page /Parent 1 0 R >>", "latin1"));
    const content = deflateSync(Buffer.from("BT (/Type /Page) Tj ET", "latin1"));
    const pdf = Buffer.concat([
      Buffer.from("%PDF-1.5\n", "latin1"),
      Buffer.from(`5 0 obj << /Length ${content.length} /Filter /FlateDecode >> stream\n`, "latin1"),
      content,
      Buffer.from("\nendstream endobj\n", "latin1"),
      Buffer.from(`6 0 obj << /Type /ObjStm /N 2 /First 8 /Length ${objstm.length} /Filter /FlateDecode >> stream\r\n`, "latin1"),
      objstm,
      Buffer.from("\nendstream endobj\n%%EOF\n", "latin1"),
    ]);
    expect(countPdfPages(pdf)).toBe(2);
  });

  it("falls back to the page tree /Count", () => {
    expect(countPdfPages(Buffer.from("%PDF-1.4\n1 0 obj << /Count 4 /Type /Pages >> endobj", "latin1"))).toBe(4);
  });

  it("rejects non-PDF bytes and PDFs without pages", () => {
    expect(() => countPdfPages(Buffer.from("hello"))).toThrow(PdfParseError);
    expect(() => countPdfPages(Buffer.from("%PDF-1.4\n%%EOF"))).toThrow(PdfParseError);
  });
});
