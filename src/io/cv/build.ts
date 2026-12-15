import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { PdfParseError, countPdfPages } from "@/io/cv/pdf";

/**
 * CV compilation (RULES §6.1): tectonic in a fresh temp dir, never next to the source, so
 * `profiles/<name>/cv/` never gets a main.pdf. The .tex content is read once, hashed and written
 * into the temp dir, so the hash is exactly what was compiled.
 *
 * The CV is compiled as a single file: `\input` of sibling files is not supported (Jake's Resume
 * is one file). tectonic runs with --untrusted (no shell escape).
 */

export const CV_BUILD_TIMEOUT_MS = 60_000;
export const CV_LOG_LINES = 30;
export const CV_MAX_PAGES = 1;

export type CvBuildCode = "CV_MISSING" | "CV_BUILD_FAILED" | "CV_BUILD_TIMEOUT" | "CV_NOT_ONE_PAGE";

export interface CvBuildOk {
  ok: true;
  pages: number;
  /** sha256 (hex) of the .tex content that was compiled. */
  hash: string;
  /** Absolute path of the copied PDF, or null when no destination was asked for. */
  pdf: string | null;
  /** sha256 (hex) of the PDF that was built and checked. */
  pdf_hash: string;
}

export interface CvBuildFailure {
  ok: false;
  code: CvBuildCode;
  message: string;
  /** Absent only for CV_MISSING. */
  hash?: string;
  /** CV_NOT_ONE_PAGE only. */
  pages?: number;
  /** Last log lines (CV_BUILD_FAILED / CV_BUILD_TIMEOUT). */
  log?: string[];
  /** tectonic could not be started: the CV itself was not judged. */
  tool_missing?: true;
}

export type CvBuildResult = CvBuildOk | CvBuildFailure;

export interface BuildCvOptions {
  /** Destination PDF path; the PDF is copied there only when the build passes. */
  out?: string;
  /** Default CV_MAX_PAGES (1). More pages → CV_NOT_ONE_PAGE. */
  maxPages?: number;
  /** Default CV_BUILD_TIMEOUT_MS (60 s). */
  timeoutMs?: number;
  /** tectonic binary (tests only). */
  tectonic?: string;
}

export function sha256Hex(content: string | Buffer): string {
  return createHash("sha256").update(content).digest("hex");
}

function tail(text: string, lines: number): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l !== "")
    .slice(-lines);
}

interface RunResult {
  kind: "exit" | "timeout" | "spawn_error";
  status: number | null;
  output: string;
  error?: string;
}

function runTectonic(bin: string, dir: string, file: string, timeoutMs: number): Promise<RunResult> {
  return new Promise((resolve) => {
    let output = "";
    let settled = false;
    const done = (r: RunResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(r);
    };
    const child = spawn(bin, ["--untrusted", "--chatter", "minimal", "--color", "never", "--outdir", dir, file], {
      cwd: dir,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const collect = (d: Buffer) => {
      output += d.toString("utf8");
      if (output.length > 200_000) output = output.slice(-100_000);
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    // Settle on timeout without waiting for "close": a grandchild may keep the pipes open.
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      done({ kind: "timeout", status: null, output });
    }, timeoutMs);
    child.on("error", (err) => done({ kind: "spawn_error", status: null, output, error: err.message }));
    child.on("close", (status) => done({ kind: "exit", status, output }));
  });
}

/**
 * Compiles `texPath` and checks the page count. Never throws for a CV problem: every failure is
 * a CvBuildFailure with its code. The temp dir is always removed.
 */
export async function buildCv(texPath: string, opts: BuildCvOptions = {}): Promise<CvBuildResult> {
  const timeoutMs = opts.timeoutMs ?? CV_BUILD_TIMEOUT_MS;
  const maxPages = opts.maxPages ?? CV_MAX_PAGES;

  let content: Buffer;
  try {
    content = readFileSync(texPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "EISDIR" || code === "ENOTDIR") {
      return { ok: false, code: "CV_MISSING", message: `CV source not found: ${texPath}` };
    }
    throw err;
  }
  const hash = sha256Hex(content);

  const dir = mkdtempSync(path.join(os.tmpdir(), "jat-cv-"));
  try {
    writeFileSync(path.join(dir, "cv.tex"), content);
    const r = await runTectonic(opts.tectonic ?? "tectonic", dir, "cv.tex", timeoutMs);

    if (r.kind === "timeout") {
      return {
        ok: false,
        code: "CV_BUILD_TIMEOUT",
        message: `tectonic did not finish in ${Math.round(timeoutMs / 1000)} s; fill its cache first: pnpm -s jat doctor --warm`,
        hash,
        log: tail(r.output, CV_LOG_LINES),
      };
    }
    if (r.kind === "spawn_error") {
      return {
        ok: false,
        code: "CV_BUILD_FAILED",
        message: `tectonic could not be started (${r.error}); check it with: pnpm -s jat doctor`,
        hash,
        log: [],
        tool_missing: true,
      };
    }
    const pdfPath = path.join(dir, "cv.pdf");
    let pdf: Buffer | undefined;
    try {
      pdf = readFileSync(pdfPath);
    } catch {
      pdf = undefined;
    }
    if (r.status !== 0 || !pdf) {
      return {
        ok: false,
        code: "CV_BUILD_FAILED",
        message: r.status !== 0 ? `tectonic exited with status ${r.status}` : "tectonic produced no PDF",
        hash,
        log: tail(r.output, CV_LOG_LINES),
      };
    }

    let pages: number;
    try {
      pages = countPdfPages(pdf);
    } catch (err) {
      if (!(err instanceof PdfParseError)) throw err;
      return { ok: false, code: "CV_BUILD_FAILED", message: `could not read the PDF: ${err.message}`, hash, log: [] };
    }
    if (pages > maxPages) {
      return {
        ok: false,
        code: "CV_NOT_ONE_PAGE",
        message: `the CV is ${pages} pages; it must fit on ${maxPages} page${maxPages === 1 ? "" : "s"}`,
        hash,
        pages,
      };
    }

    let out: string | null = null;
    if (opts.out) {
      out = path.resolve(/*turbopackIgnore: true*/ opts.out);
      mkdirSync(path.dirname(out), { recursive: true });
      writeFileSync(out, pdf); // the bytes that were counted and hashed
    }
    return { ok: true, pages, hash, pdf: out, pdf_hash: sha256Hex(pdf) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
