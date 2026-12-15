import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Command } from "commander";
import { installHint } from "@/core/install-hints";
import { findPersonalData } from "@/core/security/personal-data";
import { activeCvSource } from "@/io/cv/master";
import { dataDir, jatRoot } from "@/io/paths";
import { TEMPLATE_PROFILE } from "@/io/profile/create";
import { listProfiles } from "@/io/profile/current";
import { loadCvSettings } from "@/io/profile/load";
import { printJson } from "@/cli/output";

export const MIN_NODE = "22.13.0";
export const WARM_TIMEOUT_MS = 10 * 60 * 1000;

export interface Check {
  name: "node" | "tectonic" | "data_dir" | "personal_data" | "tectonic_warm";
  ok: boolean;
  detail: string;
  /** Not installed, and nothing needs it: `ok` stays true. */
  optional?: true;
  /** Missing tools only: what to install, in Turkish, for this platform. */
  fix?: string;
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

export function checkNode(version: string = process.version): Check {
  const ok = versionAtLeast(version, MIN_NODE);
  return ok
    ? { name: "node", ok, detail: version }
    : { name: "node", ok, detail: `${version} < ${MIN_NODE}`, fix: installHint("node") };
}

export function checkTectonic(bin = "tectonic"): Check {
  const r = spawnSync(bin, ["--version"], { encoding: "utf8", timeout: 15_000 });
  if (r.error || r.status !== 0) {
    return { name: "tectonic", ok: false, detail: "tectonic not found on PATH", fix: installHint("tectonic") };
  }
  return { name: "tectonic", ok: true, detail: r.stdout.trim() };
}

/** Profiles whose CV is LaTeX: tailored per job, or a .tex that is compiled once and sent as it is (RULES §6.0). */
export function profilesNeedingTectonic(): string[] {
  return listProfiles().filter((name) => name !== TEMPLATE_PROFILE && (loadCvSettings(name).mode === "tailored" || activeCvSource(name) === "tex"));
}

/** A PDF CV is sent unchanged, so without LaTeX the computer is still fine. */
export function tectonicFor(needing: string[], check: Check = checkTectonic()): Check {
  if (check.ok) return check;
  if (needing.length > 0) return { ...check, detail: `${check.detail}; needed by: ${needing.join(", ")}` };
  return { ...check, ok: true, optional: true, detail: "not installed; only needed to tailor the CV or for a .tex CV" };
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

/**
 * The documents that fill the tectonic cache: common packages, and the CV template itself, so the
 * first build of an uploaded CV does not spend its 60 seconds downloading the template's packages.
 */
export function warmDocuments(root: string = jatRoot()): string[] {
  const template = path.join(root, "profiles", "example", "cv", "main.tex");
  return existsSync(template) ? [WARM_DOC, readFileSync(template, "utf8")] : [WARM_DOC];
}

/** Compiles the warm-up documents so tectonic downloads its bundle before the first real CV build. */
function warmTectonic(timeoutMs: number = WARM_TIMEOUT_MS): Check {
  for (const doc of warmDocuments()) {
    const check = compileWarm(doc, timeoutMs);
    if (!check.ok) return check;
  }
  return { name: "tectonic_warm", ok: true, detail: "compiled" };
}

function compileWarm(doc: string, timeoutMs: number): Check {
  const dir = mkdtempSync(path.join(os.tmpdir(), "jat-warm-"));
  try {
    const tex = path.join(dir, "warm.tex");
    writeFileSync(tex, doc);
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

/**
 * Personal data must not be tracked (git ls-files) or, with staged, about to be committed
 * (added/copied/modified/renamed only: deleting a leaked file must stay possible).
 * Not a git repo (or no git binary): passes with a note.
 */
export function checkPersonalData(root: string = jatRoot(), staged = false): Check {
  const probe = spawnSync("git", ["rev-parse", "--is-inside-work-tree"], { cwd: root, encoding: "utf8" });
  if (probe.error || probe.status !== 0 || probe.stdout.trim() !== "true") {
    return { name: "personal_data", ok: true, detail: "not a git repository: nothing to check" };
  }
  const args = staged
    ? ["diff", "--cached", "--name-only", "--diff-filter=ACMR", "--relative", "-z"]
    : ["ls-files", "-z"];
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.error || r.status !== 0) {
    return { name: "personal_data", ok: false, detail: `git ${args[0]} failed: ${(r.error?.message ?? r.stderr).trim()}` };
  }
  const bad = findPersonalData(r.stdout.split("\0"));
  if (bad.length === 0) {
    return { name: "personal_data", ok: true, detail: staged ? "no personal files staged" : "no personal files tracked" };
  }
  const where = staged ? "commit için stage'lenmiş" : "git'te izlenen";
  return { name: "personal_data", ok: false, detail: `Kişisel veri dosyası ${where}: ${bad.join(", ")}` };
}

export function runDoctor(opts: { warm?: boolean; staged?: boolean } = {}): DoctorReport {
  if (opts.staged) {
    // Light variant for the pre-commit hook: no node/tectonic probes.
    const check = checkPersonalData(jatRoot(), true);
    return { ok: check.ok, checks: [check] };
  }
  const tectonic = tectonicFor(profilesNeedingTectonic());
  const checks = [checkNode(), tectonic, checkDataDir(), checkPersonalData()];
  if (opts.warm) {
    const missing = !tectonic.ok || tectonic.optional;
    checks.push(missing ? { name: "tectonic_warm", ok: tectonic.ok, detail: "skipped: tectonic is not installed" } : warmTectonic());
  }
  return { ok: checks.every((c) => c.ok), checks };
}

export function register(program: Command): void {
  program
    .command("doctor")
    .description("Check node version, tectonic (optional unless a profile's CV is LaTeX), data dir and tracked personal files. --warm also fills the tectonic bundle cache.")
    .option("--warm", "compile a tiny LaTeX document and the CV template (10 minute timeout each)")
    .option("--staged", "only check staged files for personal data (used by the pre-commit hook)")
    .action((opts: { warm?: boolean; staged?: boolean }) => {
      const report = runDoctor({ warm: opts.warm, staged: opts.staged });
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
