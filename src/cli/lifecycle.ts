import { CliError } from "@/cli/output";
import { TRANSITION_ERROR_LABELS, type TransitionEvent, type TransitionMove, type TransitionNoop, type TransitionResult } from "@/core/status";
import type { Mode } from "@/core/status-values";
import { applyTransition } from "@/io/applications/transitions";
import {
  type Application,
  type Db,
  type Evaluation,
  getApplication,
  getJob,
  getRun,
  type Job,
  latestEvaluation,
  type Run,
  StaleWriteError,
  tx,
} from "@/io/db/repo";

/** The transition that ends the work this run mode would do; used to ask "may I work on this?". */
export function workEvent(mode: Mode): TransitionEvent {
  return mode === "real" ? { actor: "agent", kind: "about_to_submit" } : { actor: "agent", kind: "dry_prepared" };
}

/** Lookups and error mapping shared by the app, run, blocked and queue commands. */

export function requireApp(db: Db, profile: string, id: number): Application {
  const app = getApplication(db, profile, id);
  if (!app) throw new CliError("APPLICATION_NOT_FOUND", `application ${id} not found for profile ${profile}`);
  return app;
}

export function jobOf(db: Db, app: Application): Job {
  return getJob(db, app.profile, app.jobId)!; // foreign key: always there
}

/** A run that is still going; a superseded or ended run may not prepare or submit anything. */
export function requireOpenRun(db: Db, profile: string, id: number): Run {
  const run = getRun(db, profile, id);
  if (!run) throw new CliError("RUN_NOT_FOUND", `run ${id} not found for profile ${profile}`);
  if (run.endedAt !== null) {
    throw new CliError("RUN_ENDED", `run ${id} ended (${run.endReason}); start a new one with: run start`, {
      end_reason: run.endReason,
      ended_at: run.endedAt,
    });
  }
  return run;
}

/** Throws the state machine's refusal as {error, code, status}. */
export function acceptedOrThrow(app: Application, event: TransitionEvent, result: TransitionResult): TransitionMove | TransitionNoop {
  if (result.ok) return result;
  throw new CliError(
    result.code,
    `application ${app.id} is ${app.status}; ${event.kind} refused: ${TRANSITION_ERROR_LABELS[result.code]}`,
    { application_id: app.id, status: app.status, status_reason: app.statusReason },
  );
}

/** applyTransition that throws on a refusal; `changed` is false for a repeated call. */
export function transitionOrThrow(
  db: Db,
  app: Application,
  event: TransitionEvent,
  ctx: { mode?: Mode; now?: Date } = {},
): { changed: boolean; application: Application } {
  const { result, application } = applyTransition(db, app.profile, app.id, event, ctx);
  return { changed: !acceptedOrThrow(application, event, result).noop, application };
}

/** tx() with a lost race reported as STALE_WRITE. */
export function cliTx<T>(db: Db, fn: () => T): T {
  try {
    return tx(db, fn);
  } catch (err) {
    if (err instanceof StaleWriteError) throw new CliError("STALE_WRITE", `${err.message}; run the command again`);
    throw err;
  }
}

/** One application as the list commands print it. */
export function appSummary(db: Db, app: Application) {
  const job = jobOf(db, app);
  const evaluation: Evaluation | undefined = latestEvaluation(db, app.profile, job.id);
  return {
    application_id: app.id,
    job_id: job.id,
    company: job.company,
    title: job.title,
    location: job.location,
    source_site: job.sourceSite,
    url: job.url,
    apply_url: job.applyUrl,
    ats: job.ats,
    status: app.status,
    status_reason: app.statusReason,
    decision: evaluation?.decision ?? null,
    score: evaluation?.score ?? null,
    prepared: app.folder !== null,
  };
}

export type AppSummary = ReturnType<typeof appSummary>;

export function byScore(a: AppSummary, b: AppSummary): number {
  return (b.score ?? -1) - (a.score ?? -1) || a.application_id - b.application_id;
}
