import type { RemoteType } from "@/io/db/status-values";
import {
  buildSet,
  fromJsonOrNull,
  insertedId,
  iso,
  num,
  str,
  strOrNull,
  toJsonOrNull,
  type Db,
  type Row,
} from "./shared";

export interface Job {
  id: number;
  profile: string;
  sourceSite: string;
  url: string;
  canonicalUrl: string;
  applyUrl: string | null;
  ats: string | null;
  company: string;
  companyNorm: string;
  title: string;
  titleNorm: string;
  location: string | null;
  locationNorm: string | null;
  remoteType: RemoteType | null;
  postingLanguage: string | null;
  rawText: string | null;
  /** The agent's ExtractedJob (shape owned by src/core/job). */
  extracted: unknown;
  dedupeKey: string;
  discoveredAt: string;
  closed: boolean;
}

export interface NewJob {
  profile: string;
  sourceSite: string;
  url: string;
  canonicalUrl: string;
  applyUrl?: string | null;
  ats?: string | null;
  company: string;
  companyNorm: string;
  title: string;
  titleNorm: string;
  location?: string | null;
  locationNorm?: string | null;
  remoteType?: RemoteType | null;
  postingLanguage?: string | null;
  rawText?: string | null;
  extracted?: unknown;
  dedupeKey: string;
  discoveredAt?: Date;
  closed?: boolean;
}

export type JobPatch = Partial<
  Pick<
    NewJob,
    | "applyUrl"
    | "ats"
    | "location"
    | "locationNorm"
    | "remoteType"
    | "postingLanguage"
    | "rawText"
    | "extracted"
    | "closed"
  >
>;

function toJob(row: Row): Job {
  return {
    id: num(row, "id"),
    profile: str(row, "profile"),
    sourceSite: str(row, "source_site"),
    url: str(row, "url"),
    canonicalUrl: str(row, "canonical_url"),
    applyUrl: strOrNull(row, "apply_url"),
    ats: strOrNull(row, "ats"),
    company: str(row, "company"),
    companyNorm: str(row, "company_norm"),
    title: str(row, "title"),
    titleNorm: str(row, "title_norm"),
    location: strOrNull(row, "location"),
    locationNorm: strOrNull(row, "location_norm"),
    remoteType: strOrNull(row, "remote_type") as RemoteType | null,
    postingLanguage: strOrNull(row, "posting_language"),
    rawText: strOrNull(row, "raw_text"),
    extracted: fromJsonOrNull(row.extracted_json),
    dedupeKey: str(row, "dedupe_key"),
    discoveredAt: str(row, "discovered_at"),
    closed: num(row, "closed") === 1,
  };
}

/** Inserts a job. Throws a UNIQUE violation (see isUniqueViolation) on a duplicate dedupe_key or canonical_url. */
export function insertJob(db: Db, job: NewJob): Job {
  const result = db
    .prepare(
      `INSERT INTO jobs (profile, source_site, url, canonical_url, apply_url, ats, company, company_norm,
         title, title_norm, location, location_norm, remote_type, posting_language, raw_text,
         extracted_json, dedupe_key, discovered_at, closed)
       VALUES (:profile, :source_site, :url, :canonical_url, :apply_url, :ats, :company, :company_norm,
         :title, :title_norm, :location, :location_norm, :remote_type, :posting_language, :raw_text,
         :extracted_json, :dedupe_key, :discovered_at, :closed)`,
    )
    .run({
      profile: job.profile,
      source_site: job.sourceSite,
      url: job.url,
      canonical_url: job.canonicalUrl,
      apply_url: job.applyUrl ?? null,
      ats: job.ats ?? null,
      company: job.company,
      company_norm: job.companyNorm,
      title: job.title,
      title_norm: job.titleNorm,
      location: job.location ?? null,
      location_norm: job.locationNorm ?? null,
      remote_type: job.remoteType ?? null,
      posting_language: job.postingLanguage ?? null,
      raw_text: job.rawText ?? null,
      extracted_json: toJsonOrNull(job.extracted),
      dedupe_key: job.dedupeKey,
      discovered_at: iso(job.discoveredAt),
      closed: job.closed ? 1 : 0,
    });
  return getJob(db, job.profile, insertedId(result))!;
}

export function getJob(db: Db, profile: string, id: number): Job | undefined {
  const row = db.prepare("SELECT * FROM jobs WHERE profile = ? AND id = ?").get(profile, id);
  return row ? toJob(row) : undefined;
}

export function findJobByDedupeKey(db: Db, profile: string, dedupeKey: string): Job | undefined {
  const row = db.prepare("SELECT * FROM jobs WHERE profile = ? AND dedupe_key = ?").get(profile, dedupeKey);
  return row ? toJob(row) : undefined;
}

export function findJobByCanonicalUrl(db: Db, profile: string, canonicalUrl: string): Job | undefined {
  const row = db
    .prepare("SELECT * FROM jobs WHERE profile = ? AND canonical_url = ?")
    .get(profile, canonicalUrl);
  return row ? toJob(row) : undefined;
}

/** apply_url is not unique (two boards can lead to one ATS form); returns the earliest match. */
export function findJobByApplyUrl(db: Db, profile: string, applyUrl: string): Job | undefined {
  const row = db
    .prepare("SELECT * FROM jobs WHERE profile = ? AND apply_url = ? ORDER BY id LIMIT 1")
    .get(profile, applyUrl);
  return row ? toJob(row) : undefined;
}

export interface ListJobsOptions {
  /** Only jobs discovered at or after this instant. */
  since?: Date;
  limit?: number;
}

/** Newest first. */
export function listJobs(db: Db, profile: string, opts: ListJobsOptions = {}): Job[] {
  const rows = db
    .prepare(
      `SELECT * FROM jobs WHERE profile = :profile AND (:since IS NULL OR discovered_at >= :since)
       ORDER BY discovered_at DESC, id DESC LIMIT :limit`,
    )
    .all({ profile, since: opts.since ? iso(opts.since) : null, limit: opts.limit ?? -1 });
  return rows.map(toJob);
}

/** Updates the given fields; identity fields (urls, names, dedupe key) are fixed at insert. */
export function updateJob(db: Db, profile: string, id: number, patch: JobPatch): Job {
  const { sql, params } = buildSet({
    apply_url: patch.applyUrl,
    ats: patch.ats,
    location: patch.location,
    location_norm: patch.locationNorm,
    remote_type: patch.remoteType,
    posting_language: patch.postingLanguage,
    raw_text: patch.rawText,
    extracted_json: patch.extracted === undefined ? undefined : toJsonOrNull(patch.extracted),
    closed: patch.closed === undefined ? undefined : patch.closed ? 1 : 0,
  });
  if (sql) {
    const res = db
      .prepare(`UPDATE jobs SET ${sql} WHERE profile = :profile AND id = :id`)
      .run({ ...params, profile, id });
    if (Number(res.changes) === 0) throw new Error(`Job ${id} not found for profile ${profile}`);
  }
  const job = getJob(db, profile, id);
  if (!job) throw new Error(`Job ${id} not found for profile ${profile}`);
  return job;
}
