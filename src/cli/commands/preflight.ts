import type { Command } from "commander";
import { CliError, printJson } from "@/cli/output";
import { profileAction } from "@/cli/commands/profile";
import {
  FIELDS_CHECK,
  PREFLIGHT_KV_KEY,
  type PreflightCheck,
  type PreflightReport,
  type RawFile,
  type RawProfileFiles,
  registerPreflightCheck,
  runPreflightChecks,
} from "@/core/profile/preflight";
import { cvPreflightCheck } from "@/io/cv/preflight";
import type { ProfileFileKind } from "@/core/profile/schema";
import { getDb } from "@/io/db/client";
import { type Db, kvSet } from "@/io/db/repo";
import { mailPreflightCheck } from "@/io/mail/preflight";
import { ProfileError } from "@/io/profile/errors";
import { PROFILE_FILE_KINDS, parseYaml, readProfileText } from "@/io/profile/load";
import { existingProfileDir } from "@/io/profile/names";

/*
 * Extension point for P8 (cv) and P10 (mail): register the check once at module load, e.g.
 *   registerPreflightCheck("cv", cvPreflightCheck);   // from @/core/profile/preflight
 * in a module imported here. Every registered check runs unless `--skip <name>` names it.
 */
registerPreflightCheck("cv", cvPreflightCheck);
registerPreflightCheck("mail", mailPreflightCheck);

/** Reads and YAML-parses the three files without schema validation (preflight judges them). */
export function readRawProfileFiles(name: string): RawProfileFiles {
  existingProfileDir(name);
  const read = (kind: ProfileFileKind): RawFile => {
    let text: string;
    try {
      text = readProfileText(name, kind);
    } catch (err) {
      if (err instanceof ProfileError && err.code === "PROFILE_FILE_MISSING") return { status: "missing" };
      throw err;
    }
    const { doc, error } = parseYaml(text);
    return error ? { status: "yaml_error", message: error } : { status: "ok", value: doc.toJS() };
  };
  return Object.fromEntries(PROFILE_FILE_KINDS.map((kind) => [kind, read(kind)])) as RawProfileFiles;
}

export function parseSkip(raw: string | undefined): string[] {
  const names = (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s !== "");
  if (names.includes(FIELDS_CHECK)) {
    throw new CliError("INVALID_SKIP", `the "${FIELDS_CHECK}" check cannot be skipped`);
  }
  return [...new Set(names)];
}

export interface PreflightOptions {
  skip?: string[];
  now?: Date;
  /** Defaults to every registered check. */
  checks?: ReadonlyMap<string, PreflightCheck>;
  /** Defaults to getDb() (JAT_DB). */
  db?: Db;
}

/** Runs field + registered checks and caches the report in kv for the dashboard. */
export async function runPreflight(name: string, opts: PreflightOptions = {}): Promise<PreflightReport> {
  const files = readRawProfileFiles(name);
  const now = opts.now ?? new Date();
  const run = await runPreflightChecks(files, { profile: name, now, skip: opts.skip, checks: opts.checks });
  const report: PreflightReport = {
    ok: run.ok,
    profile: name,
    problems: run.problems,
    warnings: run.warnings,
    checked_at: now.toISOString(),
    checks: run.checks,
    skipped: run.skipped,
  };
  kvSet(opts.db ?? getDb(), name, PREFLIGHT_KV_KEY, report, now);
  return report;
}

export function register(program: Command): void {
  program
    .command("preflight")
    .description(
      "RULES §2.1 preflight: required fields, template values, salaries, sites, thresholds + registered checks " +
        "(cv, mail). Lists every problem; exit 0 when ok, 2 otherwise. The result is cached in kv for the dashboard.",
    )
    .argument("<profile>", "profile name")
    .option("--skip <checks>", "comma-separated registered checks to skip, e.g. cv,mail")
    .action((name: string, opts: { skip?: string }) =>
      profileAction(async () => {
        const report = await runPreflight(name, { skip: parseSkip(opts.skip) });
        if (report.ok) {
          printJson(report);
          return;
        }
        printJson({ ...report, error: `preflight failed: ${report.problems.length} problem(s)`, code: "PREFLIGHT_FAILED" });
        process.exitCode = 2;
      }),
    );
}
