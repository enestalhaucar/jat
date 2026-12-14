import type { Decision } from "@/io/db/status-values";
import {
  fromJson,
  fromJsonOrNull,
  insertedId,
  iso,
  num,
  numOrNull,
  str,
  strOrNull,
  toJson,
  toJsonOrNull,
  type Db,
  type Row,
} from "./shared";

export interface Evaluation {
  id: number;
  jobId: number;
  profile: string;
  decision: Decision;
  reasonCodes: string[];
  score: number | null;
  scoreReasons: string | null;
  /** Per-filter results (shape owned by src/core/rules). */
  filters: unknown;
  createdAt: string;
}

export interface NewEvaluation {
  jobId: number;
  profile: string;
  decision: Decision;
  reasonCodes?: string[];
  score?: number | null;
  scoreReasons?: string | null;
  filters?: unknown;
  createdAt?: Date;
}

function toEvaluation(row: Row): Evaluation {
  return {
    id: num(row, "id"),
    jobId: num(row, "job_id"),
    profile: str(row, "profile"),
    decision: str(row, "decision") as Decision,
    reasonCodes: fromJson<string[]>(row.reason_codes_json!),
    score: numOrNull(row, "score"),
    scoreReasons: strOrNull(row, "score_reasons"),
    filters: fromJsonOrNull(row.filters_json),
    createdAt: str(row, "created_at"),
  };
}

/** Appends an evaluation; earlier ones stay as history. */
export function insertEvaluation(db: Db, ev: NewEvaluation): Evaluation {
  const result = db
    .prepare(
      `INSERT INTO evaluations (job_id, profile, decision, reason_codes_json, score, score_reasons, filters_json, created_at)
       VALUES (:job_id, :profile, :decision, :reason_codes_json, :score, :score_reasons, :filters_json, :created_at)`,
    )
    .run({
      job_id: ev.jobId,
      profile: ev.profile,
      decision: ev.decision,
      reason_codes_json: toJson(ev.reasonCodes ?? []),
      score: ev.score ?? null,
      score_reasons: ev.scoreReasons ?? null,
      filters_json: toJsonOrNull(ev.filters),
      created_at: iso(ev.createdAt),
    });
  const row = db.prepare("SELECT * FROM evaluations WHERE id = ?").get(insertedId(result))!;
  return toEvaluation(row);
}

/** The current evaluation of a job: the last one inserted (highest id), whatever its timestamp. */
export function latestEvaluation(db: Db, profile: string, jobId: number): Evaluation | undefined {
  const row = db
    .prepare("SELECT * FROM evaluations WHERE profile = ? AND job_id = ? ORDER BY id DESC LIMIT 1")
    .get(profile, jobId);
  return row ? toEvaluation(row) : undefined;
}

/** All evaluations of a job, oldest first. */
export function listEvaluations(db: Db, profile: string, jobId: number): Evaluation[] {
  return db
    .prepare("SELECT * FROM evaluations WHERE profile = ? AND job_id = ? ORDER BY id")
    .all(profile, jobId)
    .map(toEvaluation);
}
