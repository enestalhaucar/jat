import type { SQLInputValue } from "node:sqlite";
import { REASON_CODE_LABELS } from "@/core/rules/codes";
import {
  BLOCKED_TYPE_LABELS,
  STATUS_REASON_LABELS,
  type BlockedType,
} from "@/core/status-values";
import type { SortKey } from "@/core/dashboard/lists";
import { isUncertainSubmit } from "@/io/applications/transitions";
import { addListFilters, EVAL_SCORE, orderBy, type ListFilters } from "@/io/dashboard/list-query";
import {
  fromJson,
  getApplication,
  listBlockedItems,
  num,
  numOrNull,
  str,
  strOrNull,
  type Db,
  type Row,
} from "@/io/db/repo";

/**
 * Read side of the Queue, Blocked and Skipped pages (RULES §8, §10, §3.6). Rows are always scoped
 * to one profile. Reason codes come from the latest evaluation of the job; a code the label table
 * does not know is shown raw.
 */

export const QUEUE_PAGE_SIZE = 50;

export interface CodeLabel {
  code: string;
  label: string;
}

function labelFor(code: string): CodeLabel {
  return { code, label: (REASON_CODE_LABELS as Record<string, string>)[code] ?? code };
}

function codesOf(json: string | null): CodeLabel[] {
  if (!json) return [];
  try {
    const v = fromJson<unknown>(json);
    return Array.isArray(v) ? v.filter((c): c is string => typeof c === "string").map(labelFor) : [];
  } catch {
    return [];
  }
}

/** The newest evaluation of the application's job, as correlated subselects. */
const EVAL_REASONS = `(SELECT e.score_reasons FROM evaluations e WHERE e.job_id = a.job_id AND e.profile = a.profile ORDER BY e.id DESC LIMIT 1)`;
const EVAL_CODES = `(SELECT e.reason_codes_json FROM evaluations e WHERE e.job_id = a.job_id AND e.profile = a.profile ORDER BY e.id DESC LIMIT 1)`;

const FROM = "FROM applications a JOIN jobs j ON j.id = a.job_id AND j.profile = a.profile";

// ---------------------------------------------------------------------------------------------
// Queue

export interface QueueItem {
  applicationId: number;
  jobId: number;
  company: string;
  title: string;
  site: string;
  postingUrl: string;
  score: number | null;
  scoreReasons: string | null;
  reasonCodes: CodeLabel[];
  /** Why the row is queued when it came back from a stop (CAPTCHA, test, currency); null for a normal queue decision. */
  statusReasonLabel: string | null;
  discoveredAt: string;
  approved: boolean;
  approvedAt: string | null;
}

export interface QueueFilters extends ListFilters {
  site?: string;
  /** Default: best score first, the order in which the owner decides. */
  sort?: SortKey;
}

export interface QueueView {
  /** The rows that match the filters; both groups in the chosen order. */
  approved: QueueItem[];
  pending: QueueItem[];
  /** Queued rows without any filter. */
  total: number;
  /** Sites present in the queue, for the filter bar. */
  sites: string[];
}

function toQueueItem(r: Row): QueueItem {
  const reason = strOrNull(r, "status_reason");
  const approvedAt = strOrNull(r, "queue_approved_at");
  return {
    applicationId: num(r, "id"),
    jobId: num(r, "job_id"),
    company: str(r, "company"),
    title: str(r, "title"),
    site: str(r, "site"),
    postingUrl: str(r, "url"),
    score: numOrNull(r, "score"),
    scoreReasons: strOrNull(r, "score_reasons"),
    reasonCodes: codesOf(strOrNull(r, "codes")),
    statusReasonLabel: reason ? ((STATUS_REASON_LABELS as Record<string, string>)[reason] ?? reason) : null,
    discoveredAt: str(r, "discovered_at"),
    approved: approvedAt !== null && strOrNull(r, "queue_approved_by") === "user",
    approvedAt,
  };
}

export function loadQueue(db: Db, profile: string, filters: QueueFilters = {}): QueueView {
  const site = "COALESCE(a.apply_site, j.source_site)";
  const where = ["a.profile = :profile", "a.status = 'queued'"];
  const params: Record<string, SQLInputValue> = { profile };
  const queued = db.prepare(`SELECT ${site} AS site ${FROM} WHERE ${where.join(" AND ")}`).all(params).map((r) => str(r, "site"));
  if (filters.site?.trim()) {
    where.push(`${site} = :site`);
    params.site = filters.site.trim();
  }
  addListFilters(where, params, filters);
  const items = db
    .prepare(
      `SELECT a.id, a.job_id, a.status_reason, a.queue_approved_at, a.queue_approved_by,
              j.company, j.title, j.url, j.discovered_at, ${site} AS site,
              ${EVAL_SCORE} AS score, ${EVAL_REASONS} AS score_reasons, ${EVAL_CODES} AS codes
       ${FROM} WHERE ${where.join(" AND ")}
       ORDER BY ${orderBy(filters.sort ?? "score_desc", "j.discovered_at")}`,
    )
    .all(params)
    .map(toQueueItem);
  return {
    approved: items.filter((i) => i.approved),
    pending: items.filter((i) => !i.approved),
    total: queued.length,
    sites: [...new Set(queued)].sort(),
  };
}

// ---------------------------------------------------------------------------------------------
// Blocked

export interface BlockedEntry {
  id: number;
  type: BlockedType;
  typeLabel: string;
  text: string | null;
  url: string | null;
  createdAt: string;
}

export interface BlockedRow {
  applicationId: number;
  company: string;
  title: string;
  postingUrl: string;
  statusReason: string | null;
  statusReasonLabel: string | null;
  /** The owner settles it here (three choices) instead of through /jat-answer. */
  uncertainSubmit: boolean;
  /** Primary type of the block: the first open item's, else derived from the reason. */
  types: BlockedType[];
  items: BlockedEntry[];
  since: string;
}

export function loadBlocked(db: Db, profile: string): BlockedRow[] {
  const open = listBlockedItems(db, profile, { state: "open" });
  const rows = db
    .prepare(
      `SELECT a.id, a.status_reason, a.updated_at, j.company, j.title, j.url
       ${FROM} WHERE a.profile = :profile AND a.status = 'blocked'
       ORDER BY a.updated_at DESC, a.id DESC`,
    )
    .all({ profile });
  return rows.map((r) => {
    const id = num(r, "id");
    const reason = strOrNull(r, "status_reason");
    const items = open
      .filter((b) => b.applicationId === id)
      .map<BlockedEntry>((b) => ({
        id: b.id,
        type: b.type,
        typeLabel: BLOCKED_TYPE_LABELS[b.type],
        text: b.text,
        url: b.url,
        createdAt: b.createdAt,
      }));
    return {
      applicationId: id,
      company: str(r, "company"),
      title: str(r, "title"),
      postingUrl: str(r, "url"),
      statusReason: reason,
      statusReasonLabel: reason ? ((STATUS_REASON_LABELS as Record<string, string>)[reason] ?? reason) : null,
      uncertainSubmit: isUncertainSubmit(db, getApplication(db, profile, id)!),
      types: [...new Set(items.map((i) => i.type))],
      items,
      since: str(r, "updated_at"),
    };
  });
}

// ---------------------------------------------------------------------------------------------
// Skipped

export interface SkippedFilters extends ListFilters {
  /** Reason code (evaluation code or status reason). */
  code?: string;
  /** Default: newest first. */
  sort?: SortKey;
  /** 1-based. */
  page?: number;
}

export interface SkippedRow {
  applicationId: number;
  company: string;
  title: string;
  postingUrl: string;
  score: number | null;
  /** Latest evaluation's codes when the rules engine skipped it, otherwise the application's status reason. */
  reasons: CodeLabel[];
  scoreReasons: string | null;
  date: string;
}

export interface SkippedList {
  rows: SkippedRow[];
  total: number;
  page: number;
  pageCount: number;
  pageSize: number;
  /** Every code present on the profile's skipped rows, for the filter. */
  codes: CodeLabel[];
}

/** Evaluation codes plus the status reason of a skipped application, as a set of rows (code). */
const CODES_OF_ROW = `(SELECT value AS code FROM json_each(COALESCE(${EVAL_CODES}, '[]'))
                       UNION SELECT a.status_reason WHERE a.status_reason IS NOT NULL)`;

export function listSkipped(db: Db, profile: string, filters: SkippedFilters = {}): SkippedList {
  const where = ["a.profile = :profile", "a.status = 'skipped'"];
  const params: Record<string, SQLInputValue> = { profile };
  const code = filters.code?.trim();
  if (code) {
    where.push(`:code IN ${CODES_OF_ROW}`);
    params.code = code;
  }
  addListFilters(where, params, filters);
  const whereSql = where.join(" AND ");
  const total = num(db.prepare(`SELECT COUNT(*) AS n ${FROM} WHERE ${whereSql}`).get(params)!, "n");
  const pageCount = Math.max(1, Math.ceil(total / QUEUE_PAGE_SIZE));
  const page = Math.min(Math.max(1, Math.trunc(filters.page ?? 1) || 1), pageCount);

  const rows = db
    .prepare(
      `SELECT a.id, a.status_reason, a.updated_at, j.company, j.title, j.url,
              ${EVAL_SCORE} AS score, ${EVAL_REASONS} AS score_reasons, ${EVAL_CODES} AS codes
       ${FROM} WHERE ${whereSql}
       ORDER BY ${orderBy(filters.sort ?? "date_desc", "a.updated_at")} LIMIT :limit OFFSET :offset`,
    )
    .all({ ...params, limit: QUEUE_PAGE_SIZE, offset: (page - 1) * QUEUE_PAGE_SIZE })
    .map<SkippedRow>((r) => {
      let reasons = codesOf(strOrNull(r, "codes"));
      const status = strOrNull(r, "status_reason");
      // Only a SCORE_SKIP is explained by the evaluation's codes; any other skip came after it (the
      // owner's decision, a duplicate, the application page) and the codes say why it was accepted.
      if (status && (status !== "SCORE_SKIP" || reasons.length === 0)) {
        reasons = [{ code: status, label: (STATUS_REASON_LABELS as Record<string, string>)[status] ?? status }];
      }
      return {
        applicationId: num(r, "id"),
        company: str(r, "company"),
        title: str(r, "title"),
        postingUrl: str(r, "url"),
        score: numOrNull(r, "score"),
        reasons,
        scoreReasons: strOrNull(r, "score_reasons"),
        date: str(r, "updated_at"),
      };
    });

  return { rows, total, page, pageCount, pageSize: QUEUE_PAGE_SIZE, codes: skippedCodes(db, profile) };
}

function skippedCodes(db: Db, profile: string): CodeLabel[] {
  const seen = new Set<string>();
  const rows = db
    .prepare(`SELECT ${EVAL_CODES} AS codes, a.status_reason FROM applications a WHERE a.profile = :profile AND a.status = 'skipped'`)
    .all({ profile });
  for (const r of rows) {
    for (const c of codesOf(strOrNull(r, "codes"))) seen.add(c.code);
    const s = strOrNull(r, "status_reason");
    if (s) seen.add(s);
  }
  return [...seen]
    .map((c) => ({ code: c, label: (REASON_CODE_LABELS as Record<string, string>)[c] ?? (STATUS_REASON_LABELS as Record<string, string>)[c] ?? c }))
    .sort((a, b) => a.label.localeCompare(b.label, "tr"));
}
