import type { ExtractedJob } from "@/core/job/extracted";
import type { Blacklist, Profile } from "@/core/profile/schema";
import { companyFilter, jobFilter, keywordFilter } from "./blacklist";
import { fail, type FilterResult, pass, type ReasonCode, unknown } from "./codes";
import { postingLanguageFilter, requiredLanguagesFilter } from "./language";
import { locationFilter } from "./location";
import { roleFilter, techFilter } from "./role";
import { seniorityFilter } from "./seniority";
import { timezoneFilter } from "./timezone";

/**
 * The rules engine's verdict for one job (RULES §3, plan §1.5).
 *
 *   1. suspicious_signals non-empty → outcome "suspicious" (stored decision "skip")
 *   2. any filter fails             → "skip" with every failing code
 *   3. any filter unknown           → "queue" with every unknown code (never "auto", RULES §1.2)
 *   4. score ≥ auto_apply → "auto"; ≥ review → "queue"; below → "skip"; missing → "queue"
 *
 * NOT here: duplicates and "already applied" (need the database, P9a) and the daily limits,
 * including the per-company limit (RULES §5/§9, P7 src/core/limits.ts).
 */

export const OUTCOMES = ["auto", "queue", "skip", "suspicious"] as const;
export type Outcome = (typeof OUTCOMES)[number];
/** Values of evaluations.decision; a suspicious job is stored as "skip" and its application marked suspicious. */
export type StoredDecision = "auto" | "queue" | "skip";

/** What the job listing itself says, next to the agent's extraction (the jobs row). */
export interface Listing {
  url?: string | null;
  title?: string | null;
  company?: string | null;
  location?: string | null;
  rawText?: string | null;
}

export interface DecideInput {
  job: ExtractedJob;
  profile: Profile;
  blacklist: Blacklist;
  listing?: Listing;
  /** The agent's 0-100 score; null when it has not scored. */
  score: number | null;
  /** For season-dependent timezones (PT, ET). Defaults to the current time. */
  now?: Date;
}

export interface Verdict {
  outcome: Outcome;
  decision: StoredDecision;
  /** Why: the failing codes, the unknown codes, SUSPICIOUS, or the score code. Never empty. */
  codes: ReasonCode[];
  /** Every filter result, for evaluations.filters_json. */
  filters: FilterResult[];
  score: number | null;
}

function suspiciousFilter(job: ExtractedJob): FilterResult {
  if (job.suspicious_signals === null) return unknown("suspicious", "SUSPICIOUS_UNKNOWN");
  const signals = job.suspicious_signals.filter((s) => s.trim() !== "");
  return signals.length > 0
    ? fail("suspicious", "SUSPICIOUS", signals.join(", "))
    : pass("suspicious", "NOT_SUSPICIOUS");
}

function closedFilter(job: ExtractedJob): FilterResult {
  if (job.closed === null) return unknown("closed", "CLOSED_UNKNOWN");
  return job.closed ? fail("closed", "CLOSED") : pass("closed", "OPEN");
}

/** Runs every filter. The extraction wins over the listing where both have a value. */
export function runFilters(input: DecideInput): FilterResult[] {
  const { profile, blacklist, listing = {} } = input;
  const job: ExtractedJob = {
    ...input.job,
    title: input.job.title ?? listing.title ?? null,
    company: input.job.company ?? listing.company ?? null,
    location: input.job.location ?? listing.location ?? null,
  };
  const now = input.now ?? new Date();
  return [
    suspiciousFilter(job),
    closedFilter(job),
    companyFilter(job.company, profile, blacklist),
    jobFilter([listing.url, job.apply_url], blacklist),
    keywordFilter(job.title, listing.rawText ?? null, blacklist),
    roleFilter(job, profile),
    techFilter(job, profile),
    seniorityFilter(job, profile),
    locationFilter(job, profile),
    timezoneFilter(job, profile, now),
    postingLanguageFilter(job, profile),
    requiredLanguagesFilter(job),
  ];
}

function scoreVerdict(score: number | null, profile: Profile): { outcome: Outcome; code: ReasonCode } {
  if (score === null) return { outcome: "queue", code: "SCORE_MISSING" };
  if (!Number.isFinite(score) || score < 0 || score > 100) return { outcome: "queue", code: "SCORE_INVALID" };
  if (score >= profile.thresholds.auto_apply) return { outcome: "auto", code: "SCORE_AUTO" };
  if (score >= profile.thresholds.review) return { outcome: "queue", code: "SCORE_REVIEW" };
  return { outcome: "skip", code: "SCORE_BELOW_REVIEW" };
}

function verdict(outcome: Outcome, codes: ReasonCode[], filters: FilterResult[], score: number | null): Verdict {
  return { outcome, decision: outcome === "suspicious" ? "skip" : outcome, codes, filters, score };
}

export function decide(input: DecideInput): Verdict {
  const filters = runFilters(input);
  const score = input.score;
  const suspicious = filters.find((f) => f.filter === "suspicious" && f.result === "fail");
  if (suspicious) return verdict("suspicious", [suspicious.code], filters, score);

  const failed = filters.filter((f) => f.result === "fail").map((f) => f.code);
  if (failed.length > 0) return verdict("skip", failed, filters, score);

  const unknowns = filters.filter((f) => f.result === "unknown").map((f) => f.code);
  if (unknowns.length > 0) return verdict("queue", unknowns, filters, score);

  const byScore = scoreVerdict(score, input.profile);
  return verdict(byScore.outcome, [byScore.code], filters, score);
}
