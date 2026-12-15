import type { SQLInputValue } from "node:sqlite";
import { type Actor, APPLIED_ELSEWHERE, type ApplicationStatus, type Mode } from "@/io/db/status-values";
import {
  buildSet,
  fromJson,
  fromJsonOrNull,
  insertedId,
  iso,
  isoOrNull,
  num,
  numOrNull,
  StaleWriteError,
  str,
  strOrNull,
  toJson,
  toJsonOrNull,
  tx,
  type Db,
  type Row,
} from "./shared";
import { localDayRange } from "@/core/time";

export interface ApplicationNote {
  at: string;
  text: string;
  by?: Actor;
}

export interface Application {
  id: number;
  jobId: number;
  profile: string;
  status: ApplicationStatus;
  /** Reason code for the current status, e.g. UNCERTAIN_SUBMIT for `blocked`. */
  statusReason: string | null;
  mode: Mode;
  /** Site key where the form is submitted (e.g. greenhouse); per-site limits count by this. */
  applySite: string | null;
  folder: string | null;
  cvTexPath: string | null;
  cvPdfPath: string | null;
  cvBuildHash: string | null;
  /** sha256 of the cv.pdf that `app applying` accepted for upload. */
  cvPdfHash: string | null;
  coverPath: string | null;
  answers: unknown;
  evidencePath: string | null;
  queueApprovedAt: string | null;
  queueApprovedBy: "user" | null;
  submittedAt: string | null;
  /** APPLIED_ELSEWHERE rows: when the owner applied, as the site shows it; null when it does not say. */
  appliedElsewhereAt: string | null;
  createdAt: string;
  updatedAt: string;
  notes: ApplicationNote[];
}

export interface NewApplication {
  jobId: number;
  profile: string;
  status: ApplicationStatus;
  statusReason?: string | null;
  mode?: Mode;
  applySite?: string | null;
  /** Who created it; recorded on the initial status event. */
  by: Actor;
  reason?: string | null;
  now?: Date;
}

/** Mutable non-status fields. Status changes go through recordStatusChange. */
export interface ApplicationPatch {
  mode?: Mode;
  applySite?: string | null;
  folder?: string | null;
  cvTexPath?: string | null;
  cvPdfPath?: string | null;
  cvBuildHash?: string | null;
  cvPdfHash?: string | null;
  coverPath?: string | null;
  answers?: unknown;
  evidencePath?: string | null;
  submittedAt?: Date | null;
  appliedElsewhereAt?: Date;
  /** Set together; the schema refuses one without the other. Only the dashboard sets these. */
  queueApproval?: { at: Date; by: "user" } | null;
}

export interface StatusEvent {
  id: number;
  applicationId: number;
  profile: string;
  fromStatus: ApplicationStatus | null;
  toStatus: ApplicationStatus;
  reason: string | null;
  by: Actor;
  emailId: number | null;
  /** The site refused the form: this exit from `applying` was not a submit. */
  submitRejected: boolean;
  createdAt: string;
}

export interface NewStatusEvent {
  applicationId: number;
  profile: string;
  fromStatus: ApplicationStatus | null;
  toStatus: ApplicationStatus;
  reason?: string | null;
  by: Actor;
  emailId?: number | null;
  submitRejected?: boolean;
  now?: Date;
}

function toApplication(row: Row): Application {
  return {
    id: num(row, "id"),
    jobId: num(row, "job_id"),
    profile: str(row, "profile"),
    status: str(row, "status") as ApplicationStatus,
    statusReason: strOrNull(row, "status_reason"),
    mode: str(row, "mode") as Mode,
    applySite: strOrNull(row, "apply_site"),
    folder: strOrNull(row, "folder"),
    cvTexPath: strOrNull(row, "cv_tex_path"),
    cvPdfPath: strOrNull(row, "cv_pdf_path"),
    cvBuildHash: strOrNull(row, "cv_build_hash"),
    cvPdfHash: strOrNull(row, "cv_pdf_hash"),
    coverPath: strOrNull(row, "cover_path"),
    answers: fromJsonOrNull(row.answers_json),
    evidencePath: strOrNull(row, "evidence_path"),
    queueApprovedAt: strOrNull(row, "queue_approved_at"),
    queueApprovedBy: strOrNull(row, "queue_approved_by") as "user" | null,
    submittedAt: strOrNull(row, "submitted_at"),
    appliedElsewhereAt: strOrNull(row, "applied_elsewhere_at"),
    createdAt: str(row, "created_at"),
    updatedAt: str(row, "updated_at"),
    notes: fromJson<ApplicationNote[]>(row.notes_json!),
  };
}

function toStatusEvent(row: Row): StatusEvent {
  return {
    id: num(row, "id"),
    applicationId: num(row, "application_id"),
    profile: str(row, "profile"),
    fromStatus: strOrNull(row, "from_status") as ApplicationStatus | null,
    toStatus: str(row, "to_status") as ApplicationStatus,
    reason: strOrNull(row, "reason"),
    by: str(row, "by") as Actor,
    emailId: numOrNull(row, "email_id"),
    submitRejected: num(row, "submit_rejected") === 1,
    createdAt: str(row, "created_at"),
  };
}

/**
 * Creates the pipeline row of a job together with its initial status event (from = null).
 * Throws a UNIQUE violation if the job already has one.
 */
export function insertApplication(db: Db, app: NewApplication): Application {
  return tx(db, () => {
    const at = iso(app.now);
    const result = db
      .prepare(
        `INSERT INTO applications (job_id, profile, status, status_reason, mode, apply_site, created_at, updated_at)
         VALUES (:job_id, :profile, :status, :status_reason, :mode, :apply_site, :at, :at)`,
      )
      .run({
        job_id: app.jobId,
        profile: app.profile,
        status: app.status,
        status_reason: app.statusReason ?? null,
        mode: app.mode ?? "real",
        apply_site: app.applySite ?? null,
        at,
      });
    const id = insertedId(result);
    insertStatusEvent(db, {
      applicationId: id,
      profile: app.profile,
      fromStatus: null,
      toStatus: app.status,
      reason: app.reason ?? app.statusReason ?? null,
      by: app.by,
      now: app.now,
    });
    return getApplication(db, app.profile, id)!;
  });
}

export function getApplication(db: Db, profile: string, id: number): Application | undefined {
  const row = db.prepare("SELECT * FROM applications WHERE profile = ? AND id = ?").get(profile, id);
  return row ? toApplication(row) : undefined;
}

export function getApplicationByJob(db: Db, profile: string, jobId: number): Application | undefined {
  const row = db.prepare("SELECT * FROM applications WHERE profile = ? AND job_id = ?").get(profile, jobId);
  return row ? toApplication(row) : undefined;
}

export interface ApplicationsByStatusOptions {
  /** Only queued rows the user approved (true) or did not approve (false). */
  approved?: boolean;
  mode?: Mode;
  limit?: number;
}

/** SQL condition on `applications a`: the site showed it as applied to before JAT sent anything. */
export const APPLIED_ELSEWHERE_SQL = `EXISTS (
  SELECT 1 FROM status_events x WHERE x.application_id = a.id AND x.profile = a.profile AND x.reason = '${APPLIED_ELSEWHERE}')`;

/** Applications in any of `statuses`, most recently updated first. */
export function applicationsByStatus(
  db: Db,
  profile: string,
  statuses: readonly ApplicationStatus[],
  opts: ApplicationsByStatusOptions = {},
): Application[] {
  if (statuses.length === 0) return [];
  const params: SQLInputValue[] = [profile, ...statuses];
  let sql = `SELECT * FROM applications WHERE profile = ? AND status IN (${statuses.map(() => "?").join(", ")})`;
  if (opts.approved !== undefined) {
    sql += opts.approved ? " AND queue_approved_at IS NOT NULL" : " AND queue_approved_at IS NULL";
  }
  if (opts.mode) {
    sql += " AND mode = ?";
    params.push(opts.mode);
  }
  sql += " ORDER BY updated_at DESC, id DESC LIMIT ?";
  params.push(opts.limit ?? -1);
  return db
    .prepare(sql)
    .all(...params)
    .map(toApplication);
}

/** Updates non-status fields and bumps updated_at. */
export function updateApplication(
  db: Db,
  profile: string,
  id: number,
  patch: ApplicationPatch,
  now: Date = new Date(),
): Application {
  const { sql, params } = buildSet({
    mode: patch.mode,
    apply_site: patch.applySite,
    folder: patch.folder,
    cv_tex_path: patch.cvTexPath,
    cv_pdf_path: patch.cvPdfPath,
    cv_build_hash: patch.cvBuildHash,
    cv_pdf_hash: patch.cvPdfHash,
    cover_path: patch.coverPath,
    answers_json: patch.answers === undefined ? undefined : toJsonOrNull(patch.answers),
    evidence_path: patch.evidencePath,
    submitted_at: patch.submittedAt === undefined ? undefined : isoOrNull(patch.submittedAt),
    applied_elsewhere_at: patch.appliedElsewhereAt === undefined ? undefined : iso(patch.appliedElsewhereAt),
    queue_approved_at: patch.queueApproval === undefined ? undefined : isoOrNull(patch.queueApproval?.at),
    queue_approved_by: patch.queueApproval === undefined ? undefined : (patch.queueApproval?.by ?? null),
    updated_at: iso(now),
  });
  const res = db
    .prepare(`UPDATE applications SET ${sql} WHERE profile = :profile AND id = :id`)
    .run({ ...params, profile, id });
  if (Number(res.changes) === 0) throw new Error(`Application ${id} not found for profile ${profile}`);
  return getApplication(db, profile, id)!;
}

/** Appends a note atomically (no read-modify-write race between CLI and dashboard). */
export function appendApplicationNote(
  db: Db,
  profile: string,
  id: number,
  note: { text: string; by?: Actor },
  now: Date = new Date(),
): Application {
  const at = iso(now);
  const entry: ApplicationNote = note.by ? { at, text: note.text, by: note.by } : { at, text: note.text };
  const res = db
    .prepare(
      `UPDATE applications SET notes_json = json_insert(notes_json, '$[#]', json(:entry)), updated_at = :at
       WHERE profile = :profile AND id = :id`,
    )
    .run({ entry: toJson(entry), at, profile, id });
  if (Number(res.changes) === 0) throw new Error(`Application ${id} not found for profile ${profile}`);
  return getApplication(db, profile, id)!;
}

export function insertStatusEvent(db: Db, ev: NewStatusEvent): StatusEvent {
  const result = db
    .prepare(
      `INSERT INTO status_events (application_id, profile, from_status, to_status, reason, "by", email_id, submit_rejected, created_at)
       VALUES (:application_id, :profile, :from_status, :to_status, :reason, :by, :email_id, :submit_rejected, :created_at)`,
    )
    .run({
      application_id: ev.applicationId,
      profile: ev.profile,
      from_status: ev.fromStatus,
      to_status: ev.toStatus,
      reason: ev.reason ?? null,
      by: ev.by,
      email_id: ev.emailId ?? null,
      submit_rejected: ev.submitRejected ? 1 : 0,
      created_at: iso(ev.now),
    });
  return toStatusEvent(db.prepare("SELECT * FROM status_events WHERE id = ?").get(insertedId(result))!);
}

/** History of an application, oldest first. */
export function listStatusEvents(db: Db, profile: string, applicationId: number): StatusEvent[] {
  return db
    .prepare("SELECT * FROM status_events WHERE profile = ? AND application_id = ? ORDER BY id")
    .all(profile, applicationId)
    .map(toStatusEvent);
}

export interface StatusChange {
  applicationId: number;
  profile: string;
  /** The status the caller validated the transition from; the write fails if it changed meanwhile. */
  from: ApplicationStatus;
  to: ApplicationStatus;
  /** New status_reason; omitted → cleared. */
  statusReason?: string | null;
  /** Free text / reason code for the event. Defaults to statusReason. */
  reason?: string | null;
  by: Actor;
  emailId?: number | null;
  submitRejected?: boolean;
  now?: Date;
}

/**
 * Writes a status change the caller already validated (src/core/status.ts): updates the row and
 * appends the event in one transaction. Optimistic: if the row's status is no longer `from`
 * (the dashboard and the CLI raced), nothing is written and StaleWriteError is thrown.
 *
 * A queue approval is for one submit (RULES §8), so every change ends it, queued → queued included.
 * Only a dry run keeps it: the approved submit has not been tried yet.
 */
export function recordStatusChange(db: Db, change: StatusChange): { application: Application; event: StatusEvent } {
  return tx(db, () => {
    const at = iso(change.now);
    const res = db
      .prepare(
        `UPDATE applications SET status = :to, status_reason = :status_reason, updated_at = :at,
           queue_approved_at = CASE WHEN :to = 'dry' THEN queue_approved_at END,
           queue_approved_by = CASE WHEN :to = 'dry' THEN queue_approved_by END
         WHERE profile = :profile AND id = :id AND status = :from`,
      )
      .run({
        to: change.to,
        status_reason: change.statusReason ?? null,
        at,
        profile: change.profile,
        id: change.applicationId,
        from: change.from,
      });
    if (Number(res.changes) === 0) {
      const current = getApplication(db, change.profile, change.applicationId);
      if (!current) throw new Error(`Application ${change.applicationId} not found for profile ${change.profile}`);
      throw new StaleWriteError(
        `Application ${change.applicationId} is ${current.status}, expected ${change.from}`,
      );
    }
    const event = insertStatusEvent(db, {
      applicationId: change.applicationId,
      profile: change.profile,
      fromStatus: change.from,
      toStatus: change.to,
      reason: change.reason ?? change.statusReason ?? null,
      by: change.by,
      emailId: change.emailId ?? null,
      submitRejected: change.submitRejected,
      now: change.now,
    });
    return { application: getApplication(db, change.profile, change.applicationId)!, event };
  });
}

export interface CountTodayOptions {
  profile: string;
  now: Date;
  /** IANA zone of the local day, e.g. Europe/Istanbul. */
  timeZone: string;
  /** Site key; matches applications.apply_site, falling back to jobs.source_site. */
  site?: string;
  /** Normalised company name; matches jobs.company_norm. */
  companyNorm?: string;
}

/**
 * Applications that count against today's limits (RULES §9): mode = 'real' and, within the
 * local day of `now`, either entered `applying` (a submit attempt, including ones whose outcome
 * is uncertain) or got `submitted_at`. `dry` rows never count (RULES §8). An application that
 * was attempted on two days counts on both.
 */
export function countApplicationsToday(db: Db, opts: CountTodayOptions): number {
  const { start, end } = localDayRange(opts.now, opts.timeZone);
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n
       FROM applications a JOIN jobs j ON j.id = a.job_id AND j.profile = a.profile
       WHERE a.profile = :profile
         AND a.mode = 'real'
         AND (
           (a.submitted_at >= :start AND a.submitted_at < :end)
           OR EXISTS (
             SELECT 1 FROM status_events e
             WHERE e.application_id = a.id AND e.profile = a.profile AND e.to_status = 'applying'
               AND e.created_at >= :start AND e.created_at < :end
           )
         )
         AND (:site IS NULL OR COALESCE(a.apply_site, j.source_site) = :site)
         AND (:company IS NULL OR j.company_norm = :company)`,
    )
    .get({
      profile: opts.profile,
      start: iso(start),
      end: iso(end),
      site: opts.site ?? null,
      company: opts.companyNorm ?? null,
    })!;
  return num(row, "n");
}
