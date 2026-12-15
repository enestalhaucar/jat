import { type ExtractedJob, parseExtractedJob } from "@/core/job/extracted";
import type { ProfileData } from "@/core/profile/schema";
import type { ReasonCode } from "@/core/rules/codes";
import { decide, type Verdict } from "@/core/rules/decide";
import type { ApplicationStatus } from "@/core/status-values";
import { applyTransition } from "@/io/applications/transitions";
import { type Application, type Db, insertEvaluation, type Job, latestEvaluation } from "@/io/db/repo";

/**
 * Old `auto` decisions under today's settings (RULES §3, §8). The owner's start command covers what
 * passes the filters and the threshold now, not what passed them when the job was found: raising
 * `auto_apply` or removing a country must reach the work left over from earlier runs too.
 */

export interface Redecided {
  status: ApplicationStatus;
  codes: ReasonCode[];
}

function decideAgain(data: ProfileData, job: Job, score: number | null, now: Date): Verdict {
  const parsed = parseExtractedJob(job.extracted ?? {});
  // An extraction this build cannot read counts as "could not tell": queue, never auto.
  const extracted = parsed.ok ? parsed.job : (parseExtractedJob({}) as { job: ExtractedJob }).job;
  return decide({
    job: extracted,
    profile: data.profile,
    blacklist: data.blacklist,
    listing: { url: job.url, title: job.title, company: job.company, location: job.location, rawText: job.rawText },
    score,
    now,
  });
}

/**
 * Runs the rules again on the stored extraction and score. Still `auto`, or not automatic work in
 * the first place (an approved row is the owner's decision) → null and nothing is written.
 * Otherwise the new evaluation is stored and the row leaves the work list: to the queue, or skipped
 * with the new codes. Call it inside a transaction.
 */
export function redecide(db: Db, data: ProfileData, app: Application, job: Job, now: Date): Redecided | null {
  if (app.status !== "scored" && app.status !== "dry") return null;
  if (app.queueApprovedBy === "user") return null;
  const previous = latestEvaluation(db, app.profile, job.id);
  if (previous?.decision !== "auto") return null;
  const verdict = decideAgain(data, job, previous.score, now);
  if (verdict.decision === "auto") return null;

  insertEvaluation(db, {
    jobId: job.id,
    profile: app.profile,
    decision: verdict.decision,
    reasonCodes: verdict.codes,
    score: previous.score,
    scoreReasons: previous.scoreReasons,
    filters: verdict.filters,
    createdAt: now,
  });
  const to = verdict.decision === "queue" ? "queued" : "skipped";
  const { result, application } = applyTransition(db, app.profile, app.id, { actor: "system", kind: "recheck", reason: "CRITERIA_CHANGED", to }, { now });
  if (!result.ok) throw new Error(`recheck refused from ${app.status}: ${result.code}`);
  return { status: application.status, codes: verdict.codes };
}
