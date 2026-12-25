import type { Mode } from "@/io/db/status-values";
import {
  buildSet,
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

export type RunCounts = Record<string, number>;

export interface Run {
  id: number;
  profile: string;
  mode: Mode;
  startedAt: string;
  endedAt: string | null;
  /** Reason code, e.g. DAILY_LIMIT, NO_JOBS, USAGE_LIMIT, USER_STOPPED. */
  endReason: string | null;
  maxApplications: number | null;
  counts: RunCounts;
  /** Resume cursor (shape owned by the run command). */
  cursor: unknown;
}

export interface NewRun {
  profile: string;
  mode: Mode;
  maxApplications?: number | null;
  now?: Date;
}

function toRun(row: Row): Run {
  return {
    id: num(row, "id"),
    profile: str(row, "profile"),
    mode: str(row, "mode") as Mode,
    startedAt: str(row, "started_at"),
    endedAt: strOrNull(row, "ended_at"),
    endReason: strOrNull(row, "end_reason"),
    maxApplications: numOrNull(row, "max_applications"),
    counts: fromJson<RunCounts>(row.counts_json!),
    cursor: fromJsonOrNull(row.cursor_json),
  };
}

export function insertRun(db: Db, run: NewRun): Run {
  const result = db
    .prepare(
      `INSERT INTO runs (profile, mode, started_at, max_applications) VALUES (:profile, :mode, :started_at, :max)`,
    )
    .run({ profile: run.profile, mode: run.mode, started_at: iso(run.now), max: run.maxApplications ?? null });
  return getRun(db, run.profile, insertedId(result))!;
}

export function getRun(db: Db, profile: string, id: number): Run | undefined {
  const row = db.prepare("SELECT * FROM runs WHERE profile = ? AND id = ?").get(profile, id);
  return row ? toRun(row) : undefined;
}

/** Most recently started run, finished or not. */
export function latestRun(db: Db, profile: string): Run | undefined {
  const row = db
    .prepare("SELECT * FROM runs WHERE profile = ? ORDER BY started_at DESC, id DESC LIMIT 1")
    .get(profile);
  return row ? toRun(row) : undefined;
}

/** Profiles with an unfinished run started after `since`: a session is probably still working. */
export function profilesRunningSince(db: Db, since: Date): string[] {
  return db
    .prepare("SELECT DISTINCT profile FROM runs WHERE ended_at IS NULL AND started_at > ? ORDER BY profile")
    .all(iso(since))
    .map((r) => str(r, "profile"));
}

/** Runs without ended_at (interrupted or still going), newest first. */
export function openRuns(db: Db, profile: string): Run[] {
  return db
    .prepare("SELECT * FROM runs WHERE profile = ? AND ended_at IS NULL ORDER BY started_at DESC, id DESC")
    .all(profile)
    .map(toRun);
}

export interface RunPatch {
  counts?: RunCounts;
  cursor?: unknown;
}

/** Saves progress (counts, resume cursor) of a run. */
export function updateRun(db: Db, profile: string, id: number, patch: RunPatch): Run {
  const { sql, params } = buildSet({
    counts_json: patch.counts === undefined ? undefined : toJson(patch.counts),
    cursor_json: patch.cursor === undefined ? undefined : toJsonOrNull(patch.cursor),
  });
  if (sql) {
    const res = db.prepare(`UPDATE runs SET ${sql} WHERE profile = :profile AND id = :id`).run({ ...params, profile, id });
    if (Number(res.changes) === 0) throw new Error(`Run ${id} not found for profile ${profile}`);
  }
  const run = getRun(db, profile, id);
  if (!run) throw new Error(`Run ${id} not found for profile ${profile}`);
  return run;
}

export interface EndRun {
  endReason: string;
  counts?: RunCounts;
  cursor?: unknown;
  now?: Date;
}

export function endRun(db: Db, profile: string, id: number, end: EndRun): Run {
  const { sql, params } = buildSet({
    ended_at: iso(end.now),
    end_reason: end.endReason,
    counts_json: end.counts === undefined ? undefined : toJson(end.counts),
    cursor_json: end.cursor === undefined ? undefined : toJsonOrNull(end.cursor),
  });
  const res = db.prepare(`UPDATE runs SET ${sql} WHERE profile = :profile AND id = :id`).run({ ...params, profile, id });
  if (Number(res.changes) === 0) throw new Error(`Run ${id} not found for profile ${profile}`);
  return getRun(db, profile, id)!;
}
