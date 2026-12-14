import type { Command } from "commander";
import { CliError, printJson } from "@/cli/output";
import { findDuplicate, parseId, readInputFile } from "@/cli/commands/job";
import { profileAction } from "@/cli/commands/profile";
import { type ExtractedJob, parseExtractedJob } from "@/core/job/extracted";
import type { ProfileData } from "@/core/profile/schema";
import type { FilterResult, ReasonCode } from "@/core/rules/codes";
import { decide, type Outcome, type StoredDecision } from "@/core/rules/decide";
import { canonicalUrl } from "@/core/rules/normalize";
import { transition, type TransitionEvent } from "@/core/status";
import type { ApplicationStatus, SuspiciousReason } from "@/core/status-values";
import { getDb } from "@/io/db/client";
import {
  type Db,
  getApplicationByJob,
  getJob,
  insertEvaluation,
  type JobPatch,
  recordStatusChange,
  StaleWriteError,
  tx,
  updateJob,
} from "@/io/db/repo";
import { loadProfileOrThrow } from "@/io/profile/load";

/**
 * `jat eval save` (plan P9a): the agent hands in its extraction and score; the code decides
 * (src/core/rules/decide.ts), stores the evaluation and moves the application (src/core/status.ts).
 *
 * Re-running on an evaluated job: the new evaluation is stored only when the state machine accepts
 * the resulting status (same status → no-op; suspicious from any non-terminal status). Otherwise
 * nothing is written and the transition's error code is returned (exit 2), so the latest
 * evaluation and the application status never disagree.
 */

/**
 * Maps the free-text suspicious_signals to a status reason (RULES §10); first match wins, no match
 * → OTHER_SUSPICIOUS. Substring patterns (JS \b is ASCII-only and misses "ücret").
 */
const SUSPICIOUS_PATTERNS: [RegExp, SuspiciousReason][] = [
  [/(application fee|fee|ücret)/iu, "APPLICATION_FEE"],
  [/(passport|pasaport|identity|kimlik|id card|national id|criminal record|adli sicil|payment|ödeme|iban|credit card|kredi kart)/iu, "ID_OR_PAYMENT_REQUESTED"],
  [/(telegram|whatsapp|wechat)/iu, "OFF_PLATFORM_CONTACT"],
  [/(personal e-?mail|kişisel e-?posta|gmail|hotmail|yahoo)/iu, "CV_TO_PERSONAL_EMAIL"],
];

export function suspiciousReason(signals: readonly string[] | null): SuspiciousReason {
  for (const signal of signals ?? []) {
    const hit = SUSPICIOUS_PATTERNS.find(([re]) => re.test(signal));
    if (hit) return hit[1];
  }
  return "OTHER_SUSPICIOUS";
}

export function parseScore(raw: string): number {
  const score = Number(raw);
  if (!/^\s*\d{1,3}\s*$/.test(raw) || !Number.isInteger(score) || score < 0 || score > 100) {
    throw new CliError("INVALID_SCORE", `--score must be an integer 0-100, got ${JSON.stringify(raw)}`);
  }
  return score;
}

export function parseExtractedText(text: string): ExtractedJob {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (err) {
    throw new CliError("INVALID_JSON", `--extracted-file is not valid JSON: ${(err as Error).message}`);
  }
  const parsed = parseExtractedJob(json);
  if (!parsed.ok) {
    const lines = parsed.issues.map((i) => `${i.path || "(root)"}: ${i.message}`);
    throw new CliError("EXTRACTED_INVALID", `extraction does not match ExtractedJob: ${lines.join("; ")}`, {
      issues: parsed.issues,
    });
  }
  return parsed.job;
}

/** Fields of the jobs row the extraction refines; null extraction values never erase stored ones. */
function jobPatch(job: ExtractedJob): JobPatch {
  const patch: JobPatch = { extracted: job };
  if (job.apply_url) patch.applyUrl = canonicalUrl(job.apply_url) ?? job.apply_url.trim();
  if (job.ats) patch.ats = job.ats.trim().toLowerCase();
  if (job.closed !== null) patch.closed = job.closed;
  if (job.remote_type !== null) patch.remoteType = job.remote_type;
  if (job.posting_language) patch.postingLanguage = job.posting_language.trim().toLowerCase();
  return patch;
}

export interface EvalSaveInput {
  jobId: number;
  extracted: ExtractedJob;
  score: number;
  reasons: string;
  now?: Date;
}

export interface EvalSaveAnswer {
  job_id: number;
  application_id: number;
  evaluation_id: number;
  decision: StoredDecision;
  outcome: Outcome;
  codes: ReasonCode[];
  score: number;
  /** Non-passing filters with their detail (the "why" behind codes). */
  filters: FilterResult[];
  status: ApplicationStatus;
  previous_status: ApplicationStatus;
  status_changed: boolean;
  /** Another known job already uses this apply URL (same posting from two sites). */
  apply_url_duplicate_of: number | null;
}

export function saveEvaluation(db: Db, profile: string, data: ProfileData, input: EvalSaveInput): EvalSaveAnswer {
  const reasons = input.reasons.trim();
  if (reasons === "") throw new CliError("INVALID_VALUE", "--reasons must not be empty");
  const now = input.now ?? new Date();

  try {
    return tx(db, () => {
      const job = getJob(db, profile, input.jobId);
      if (!job) throw new CliError("JOB_NOT_FOUND", `job ${input.jobId} not found for profile ${profile}`);
      const app = getApplicationByJob(db, profile, job.id);
      if (!app) throw new CliError("APPLICATION_NOT_FOUND", `job ${job.id} has no application row`);

      const verdict = decide({
        job: input.extracted,
        profile: data.profile,
        blacklist: data.blacklist,
        listing: { url: job.url, title: job.title, company: job.company, location: job.location, rawText: job.rawText },
        score: input.score,
        now,
      });

      const event: TransitionEvent =
        verdict.outcome === "suspicious"
          ? { actor: "agent", kind: "mark_suspicious", reason: suspiciousReason(input.extracted.suspicious_signals) }
          : { actor: "agent", kind: "scored", decision: verdict.decision };
      const step = transition(app.status, event, { statusReason: app.statusReason });
      if (!step.ok) {
        throw new CliError(step.code, `application ${app.id} is ${app.status}; ${verdict.outcome} cannot be applied (${step.code})`, {
          status: app.status,
          outcome: verdict.outcome,
          decision: verdict.decision,
        });
      }

      const evaluation = insertEvaluation(db, {
        jobId: job.id,
        profile,
        decision: verdict.decision,
        reasonCodes: verdict.codes,
        score: input.score,
        scoreReasons: reasons,
        filters: verdict.filters,
        createdAt: now,
      });
      const updated = updateJob(db, profile, job.id, jobPatch(input.extracted));

      let status = app.status;
      if (!step.noop) {
        status = recordStatusChange(db, {
          applicationId: app.id,
          profile,
          from: app.status,
          to: step.to,
          statusReason: step.statusReason,
          by: "agent",
          now,
        }).application.status;
      }

      const applyDup = updated.applyUrl ? findDuplicate(db, profile, updated.applyUrl, null, job.id) : null;
      return {
        job_id: job.id,
        application_id: app.id,
        evaluation_id: evaluation.id,
        decision: verdict.decision,
        outcome: verdict.outcome,
        codes: verdict.codes,
        score: input.score,
        filters: verdict.filters.filter((f) => f.result !== "pass"),
        status,
        previous_status: app.status,
        status_changed: !step.noop,
        apply_url_duplicate_of: applyDup?.job_id ?? null,
      };
    });
  } catch (err) {
    if (err instanceof StaleWriteError) throw new CliError("STALE_WRITE", `${err.message}; run eval save again`);
    throw err;
  }
}

interface SaveOptions {
  job: string;
  extractedFile: string;
  score: string;
  reasons: string;
}

export function register(program: Command): void {
  const evaluation = program.command("eval").description("Save the agent's extraction and score; the code decides.");

  evaluation
    .command("save")
    .description(
      "Validate the ExtractedJob JSON, run the rules engine with the profile and blacklist, store the " +
        "evaluation and move the application → {decision, outcome, codes, status}.",
    )
    .argument("<profile>", "profile name")
    .requiredOption("--job <id>", "job_id from `job add`")
    .requiredOption("--extracted-file <path>", "UTF-8 JSON file with the ExtractedJob (null = could not tell)")
    .requiredOption("--score <score>", "integer 0-100")
    .requiredOption("--reasons <text>", "2-3 sentence score rationale (shown on the dashboard)")
    .action((profile: string, opts: SaveOptions) =>
      profileAction(() => {
        const data = loadProfileOrThrow(profile);
        const jobId = parseId(opts.job, "--job");
        const score = parseScore(opts.score);
        const extracted = parseExtractedText(readInputFile(opts.extractedFile, "--extracted-file"));
        printJson(saveEvaluation(getDb(), profile, data, { jobId, extracted, score, reasons: opts.reasons }));
      }),
    );
}
