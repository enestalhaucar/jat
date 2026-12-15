import {
  PREFLIGHT_KV_KEY,
  type PreflightCheck,
  type PreflightCheckResult,
  type PreflightReport,
  runPreflightChecks,
} from "@/core/profile/preflight";
import { cvPreflightCheck } from "@/io/cv/preflight";
import { getDb } from "@/io/db/client";
import { type Db, kvSet } from "@/io/db/repo";
import { mailPreflightCheck } from "@/io/mail/preflight";
import { readRawFiles } from "@/io/profile/settings-form";

/** The checks every preflight runs after the fields. `jat preflight` registers them by these names. */
export const PREFLIGHT_CHECKS: ReadonlyMap<string, PreflightCheck> = new Map([
  ["cv", cvPreflightCheck],
  ["mail", mailPreflightCheck],
]);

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
  const files = readRawFiles(name);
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

/**
 * The same full preflight for the dashboard's buttons. `cv`: the verdict on a CV that was built a
 * moment ago (an upload), so it is not compiled twice.
 */
export function runDashboardPreflight(name: string, opts: { cv?: PreflightCheckResult; db?: Db } = {}): Promise<PreflightReport> {
  const checks = new Map(PREFLIGHT_CHECKS);
  const { cv } = opts;
  if (cv) checks.set("cv", () => cv);
  return runPreflight(name, { checks, db: opts.db });
}
