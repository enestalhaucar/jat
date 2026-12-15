import { type Command, Option } from "commander";
import { parseId } from "@/cli/commands/job";
import { profileAction } from "@/cli/commands/profile";
import { type AppSummary, appSummary, byScore, cliTx, jobOf, workEvent } from "@/cli/lifecycle";
import { CliError, printJson } from "@/cli/output";
import { PREFLIGHT_KV_KEY, type PreflightReport } from "@/core/profile/preflight";
import type { ProfileData } from "@/core/profile/schema";
import { type Mode, MODES } from "@/core/status-values";
import { redecide } from "@/io/applications/redecide";
import { checkTransition, flagInterruptedSubmits, sweepSilent } from "@/io/applications/transitions";
import { getDb } from "@/io/db/client";
import { applicationsByStatus, type Db, endRun, getApplication, getMailSync, insertRun, kvGet, latestRun, openRuns, type Run } from "@/io/db/repo";
import { loadProfileOrThrow } from "@/io/profile/load";
import { existingProfileDir } from "@/io/profile/names";
import { appliedElsewhereIn, closedSites, findRun, remainingFor, runCounts, skipReasons, todayTotal } from "@/io/runs";

/**
 * `jat run start | end | status` (plan P9b, RULES §8): one daily run of the agent. `run start` is
 * the only place that decides what an interrupted day leaves behind: a submit whose outcome is
 * unknown goes to the owner, never back into the work list.
 */

const HOUR_MS = 60 * 60 * 1000;
export const PREFLIGHT_MAX_AGE_MS = 24 * HOUR_MS;
export const MAIL_SYNC_MAX_AGE_MS = 2 * HOUR_MS;
/** An open run younger than this may still be working; only --force replaces it. */
export const RUN_STALE_AFTER_MS = 12 * HOUR_MS;
export const SUPERSEDED = "superseded";
export const END_REASONS = ["done", "limit", "no_jobs", "usage_limit", "user_stop", "error"] as const;
export type EndReason = (typeof END_REASONS)[number];
const MAX_NOTE_LENGTH = 2000;

/** RULES §2.1: a complete, green preflight of the last 24 hours, or PREFLIGHT_REQUIRED. */
export function requirePreflight(db: Db, profile: string, now: Date): void {
  const refuse = (state: string, message: string, extra: Record<string, unknown> = {}) =>
    new CliError("PREFLIGHT_REQUIRED", `${message}; run: pnpm -s jat preflight ${profile}`, { state, ...extra });
  const report = kvGet<PreflightReport>(db, profile, PREFLIGHT_KV_KEY)?.value;
  if (!report) throw refuse("missing", "no preflight result");
  const checked_at = report.checked_at;
  if (!report.ok) throw refuse("red", "the last preflight failed", { checked_at, problems: report.problems });
  if (report.skipped?.length) {
    throw refuse("incomplete", `the last preflight skipped ${report.skipped.join(", ")}`, { checked_at, skipped: report.skipped });
  }
  const age = now.getTime() - new Date(checked_at).getTime();
  if (!(age <= PREFLIGHT_MAX_AGE_MS)) throw refuse("stale", "the last preflight is older than 24 hours", { checked_at });
}

/**
 * RULES §8: no run without the mail of today. A "we received your application" mail settles an
 * interrupted submit and a rejection blocks its job, so the run would work from old facts. Both modes.
 */
export function requireMailSync(db: Db, profile: string, now: Date): void {
  const refuse = (state: string, message: string, extra: Record<string, unknown> = {}) =>
    new CliError("MAIL_SYNC_REQUIRED", `${message}; run: pnpm -s jat mail sync ${profile}`, { state, ...extra });
  const sync = getMailSync(db, profile);
  const last_synced_at = sync?.lastSyncedAt ?? null;
  if (sync?.lastError) throw refuse("error", "the last mail sync failed", { last_error: sync.lastError, last_synced_at });
  if (last_synced_at === null) throw refuse("missing", "the mailbox was never synced");
  const age = now.getTime() - new Date(last_synced_at).getTime();
  if (!(age <= MAIL_SYNC_MAX_AGE_MS)) throw refuse("stale", "the last mail sync is older than 2 hours", { last_synced_at });
}

export interface StartInput {
  mode: Mode;
  max?: number | null;
  force?: boolean;
  now?: Date;
}

/**
 * Auto-decided work left over from earlier runs, best score first. Decided again with the current
 * settings: what is no longer automatic moves to the queue or is skipped, and is reported instead.
 */
function resumeList(db: Db, profile: string, data: ProfileData, mode: Mode, now: Date) {
  const resume: AppSummary[] = [];
  const rechecked: (AppSummary & { codes: string[] })[] = [];
  // A dry run has nothing left to do for a row that is already `dry`.
  for (const app of applicationsByStatus(db, profile, mode === "dry" ? ["scored"] : ["scored", "dry"], { approved: false })) {
    const job = jobOf(db, app);
    if (job.closed || !checkTransition(db, profile, app, workEvent(mode), { mode }).ok) continue;
    const changed = redecide(db, data, app, job, now);
    if (changed) rechecked.push({ ...appSummary(db, getApplication(db, profile, app.id)!), codes: changed.codes });
    else resume.push(appSummary(db, app));
  }
  return { resume: resume.sort(byScore), rechecked: rechecked.sort(byScore) };
}

/**
 * Queue items the owner approved (RULES §8): sent only when the owner's start command says so. An
 * approved row that has been through a dry run belongs here too, not in the resume list.
 */
function approvedQueue(db: Db, profile: string, mode: Mode): AppSummary[] {
  return applicationsByStatus(db, profile, mode === "dry" ? ["queued"] : ["queued", "dry"], { approved: true })
    .filter((app) => !jobOf(db, app).closed)
    .map((app) => appSummary(db, app))
    .sort(byScore);
}

export function startRun(db: Db, profile: string, data: ProfileData, input: StartInput) {
  const now = input.now ?? new Date();
  requirePreflight(db, profile, now);
  requireMailSync(db, profile, now);
  return cliTx(db, () => {
    const open = openRuns(db, profile);
    const live = open.find((r) => now.getTime() - new Date(r.startedAt).getTime() < RUN_STALE_AFTER_MS);
    if (live && !input.force) {
      throw new CliError(
        "RUN_ALREADY_OPEN",
        `run ${live.id} (${live.mode}) started at ${live.startedAt} is still open; end it with run end, or use --force`,
        { run_id: live.id, mode: live.mode, started_at: live.startedAt },
      );
    }
    for (const old of open) {
      endRun(db, profile, old.id, { endReason: SUPERSEDED, counts: runCounts(db, old, now), now });
    }
    const uncertain = flagInterruptedSubmits(db, profile, now);
    const silent = sweepSilent(db, profile, now);
    const { resume, rechecked } = resumeList(db, profile, data, input.mode, now);
    const run = insertRun(db, { profile, mode: input.mode, maxApplications: input.max ?? null, now });
    return {
      run_id: run.id,
      mode: run.mode,
      max: run.maxApplications,
      started_at: run.startedAt,
      today_total: todayTotal(db, profile, now),
      remaining: remainingFor(db, run, data.profile, now),
      resume,
      rechecked,
      approved_queue: approvedQueue(db, profile, input.mode),
      uncertain: uncertain.map((app) => appSummary(db, app)),
      silent_swept: silent.length,
      sites_closed: closedSites(db, profile, now),
      superseded_runs: open.map((r) => r.id),
    };
  });
}

function runAnswer(db: Db, run: Run, now: Date) {
  const cursor = run.cursor as { note?: string } | null;
  // Read from the history, which an ended run no longer changes: nothing extra is stored.
  const until = run.endedAt === null ? now : new Date(run.endedAt);
  return {
    run_id: run.id,
    profile: run.profile,
    mode: run.mode,
    max: run.maxApplications,
    started_at: run.startedAt,
    ended_at: run.endedAt,
    end_reason: run.endReason,
    note: cursor?.note ?? null,
    counts: run.counts,
    applied_elsewhere: appliedElsewhereIn(db, run, until),
    skip_reasons: skipReasons(db, run, until),
  };
}

/** Ends a run and stores its counts. Ending twice keeps the first end (`already: true`). */
export function finishRun(db: Db, id: number, input: { reason: EndReason; note?: string | null; now?: Date }) {
  const now = input.now ?? new Date();
  return cliTx(db, () => {
    const run = findRun(db, id);
    if (!run) throw new CliError("RUN_NOT_FOUND", `run ${id} not found`);
    if (run.endedAt !== null) return { ...runAnswer(db, run, now), already: true };
    const note = input.note?.trim() ? input.note.trim().slice(0, MAX_NOTE_LENGTH) : null;
    const ended = endRun(db, run.profile, id, {
      endReason: input.reason,
      counts: runCounts(db, run, now),
      cursor: note === null ? undefined : { note },
      now,
    });
    return { ...runAnswer(db, ended, now), already: false };
  });
}

/**
 * The latest run; while it is open its counts and the remaining quota are computed live. The day's
 * total is always there: the skill needs it before a run starts.
 */
export function runStatus(db: Db, profile: string, data: ProfileData, now: Date = new Date()) {
  const run = latestRun(db, profile);
  const today_total = todayTotal(db, profile, now);
  if (!run) return { run: null, today_total };
  if (run.endedAt !== null) return { run: { ...runAnswer(db, run, now), open: false }, today_total };
  return {
    run: { ...runAnswer(db, run, now), counts: runCounts(db, run, now), open: true },
    today_total,
    remaining: remainingFor(db, run, data.profile, now),
    sites_closed: closedSites(db, profile, now),
  };
}

export function parseMax(raw: string): number {
  const n = Number(raw);
  if (!/^\d+$/.test(raw.trim()) || !Number.isSafeInteger(n) || n < 1) {
    throw new CliError("INVALID_VALUE", `--max must be a positive integer, got ${JSON.stringify(raw)}`);
  }
  return n;
}

export function register(program: Command): void {
  const run = program.command("run").description("Run lifecycle: start, end, status (RULES §8).");

  run
    .command("start")
    .description(
      "Start a run. Needs a green preflight of the last 24 h and a successful mail sync of the last 2 h. Flags submits an earlier run left unfinished (uncertain, never retried), " +
        "sweeps silent applications, decides old automatic work again with the current settings and lists the work → {run_id, mode, today_total, remaining, resume, rechecked, approved_queue, uncertain, silent_swept, sites_closed}.",
    )
    .argument("<profile>", "profile name")
    .addOption(new Option("--mode <mode>", "real submits; dry prepares everything but never submits").choices(MODES).makeOptionMandatory())
    .option("--max <n>", "at most N applications in this run")
    .option("--force", "replace a run that is still open and younger than 12 h (it ends as superseded)")
    .action((profile: string, opts: { mode: Mode; max?: string; force?: boolean }) =>
      profileAction(() => {
        existingProfileDir(profile);
        const max = opts.max === undefined ? null : parseMax(opts.max);
        const db = getDb();
        requirePreflight(db, profile, new Date()); // before the schema check: a red preflight explains more
        printJson(startRun(db, profile, loadProfileOrThrow(profile), { mode: opts.mode, max, force: opts.force }));
      }),
    );

  run
    .command("end")
    .description("End a run and store how many applications entered each status → {counts, skip_reasons}. Ending twice changes nothing (already:true).")
    .argument("<run_id>", "run_id from run start")
    .addOption(new Option("--reason <reason>", "why it ended").choices(END_REASONS).makeOptionMandatory())
    .option("--note <text>", "short note for the summary")
    .action((id: string, opts: { reason: EndReason; note?: string }) => {
      printJson(finishRun(getDb(), parseId(id, "<run_id>"), { reason: opts.reason, note: opts.note ?? null }));
    });

  run
    .command("status")
    .description("The latest run with its counts and skip reasons, and today_total (real submits today, also without a run); while it is open also the remaining quota and the closed sites.")
    .argument("<profile>", "profile name")
    .action((profile: string) =>
      profileAction(() => {
        printJson(runStatus(getDb(), profile, loadProfileOrThrow(profile)));
      }),
    );
}
