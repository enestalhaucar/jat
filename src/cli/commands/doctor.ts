import { spawnSync } from "node:child_process";
import { accessSync, constants, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Command } from "commander";
import { dataDir } from "@/io/paths";
import { printJson } from "@/cli/output";

export const MIN_NODE = "22.13.0";
export const WARM_TIMEOUT_MS = 10 * 60 * 1000;

export interface Check {
  name: "node" | "tectonic" | "data_dir" | "tectonic_warm";
  ok: boolean;
  detail: string;
}

export interface DoctorReport {
  ok: boolean;
  checks: Check[];
}

export function versionAtLeast(actual: string, min: string): boolean {
  const a = actual.replace(/^v/, "").split(".").map((n) => Number.parseInt(n, 10) || 0);
  const b = min.replace(/^v/, "").split(".").map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return true;
}

function checkNode(version: string = process.version): Check {
  const ok = versionAtLeast(version, MIN_NODE);
  return { name: "node", ok, detail: ok ? version : `${version} < ${MIN_NODE}` };
}

function checkTectonic(): Check {
  const r = spawnSync("tectonic", ["--version"], { encoding: "utf8", timeout: 15_000 });
  if (r.error || r.status !== 0) {
    return { name: "tectonic", ok: false, detail: "tectonic not found on PATH" };
  }
  return { name: "tectonic", ok: true, detail: r.stdout.trim() };
}

function checkDataDir(dir: string = dataDir()): Check {
  try {
    mkdirSync(dir, { recursive: true });
    accessSync(dir, constants.W_OK);
    const probe = path.join(dir, `.doctor-${process.pid}-${Date.now()}`);
    writeFileSync(probe, "ok");
    rmSync(probe);
    return { name: "data_dir", ok: true, detail: dir };
  } catch (err) {
    return { name: "data_dir", ok: false, detail: `${dir}: ${(err as Error).message}` };
  }
}

const WARM_DOC = String.raw`\documentclass{article}
\usepackage[T1]{fontenc}
\usepackage{lmodern}
\usepackage[margin=1in]{geometry}
\usepackage{hyperref}
\usepackage{enumitem}
\usepackage{titlesec}
\begin{document}
JAT warm-up.
\end{document}
`;

/** Compiles a tiny document so tectonic downloads its bundle before the first real CV build. */
function warmTectonic(timeoutMs: number = WARM_TIMEOUT_MS): Check {
  const dir = mkdtempSync(path.join(os.tmpdir(), "jat-warm-"));
  try {
    const tex = path.join(dir, "warm.tex");
    writeFileSync(tex, WARM_DOC);
    const r = spawnSync("tectonic", ["--chatter", "minimal", "--outdir", dir, tex], {
      encoding: "utf8",
      timeout: timeoutMs,
    });
    if (r.error) {
      const timedOut = (r.error as NodeJS.ErrnoException).code === "ETIMEDOUT";
      return { name: "tectonic_warm", ok: false, detail: timedOut ? `timed out after ${timeoutMs} ms` : r.error.message };
    }
    if (r.status !== 0) {
      return { name: "tectonic_warm", ok: false, detail: (r.stderr || r.stdout).trim().slice(-500) };
    }
    return { name: "tectonic_warm", ok: true, detail: "compiled" };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function runDoctor(opts: { warm?: boolean } = {}): DoctorReport {
  const checks = [checkNode(), checkTectonic(), checkDataDir()];
  if (opts.warm) {
    const tectonicOk = checks[1]!.ok;
    checks.push(tectonicOk ? warmTectonic() : { name: "tectonic_warm", ok: false, detail: "skipped: tectonic missing" });
  }
  return { ok: checks.every((c) => c.ok), checks };
}

export function register(program: Command): void {
  program
    .command("doctor")
    .description("Check node version, tectonic and data dir. --warm also fills the tectonic bundle cache.")
    .option("--warm", "compile a tiny LaTeX document (10 minute timeout)")
    .action((opts: { warm?: boolean }) => {
      const report = runDoctor({ warm: opts.warm });
      if (report.ok) {
        printJson(report);
        return;
      }
      // Failing environment is a user-fixable error: keep the checks, add the {error, code} contract.
      const failed = report.checks.filter((c) => !c.ok).map((c) => c.name);
      printJson({ ...report, error: `doctor checks failed: ${failed.join(", ")}`, code: "DOCTOR_FAILED" });
      process.exitCode = 2;
    });
}
