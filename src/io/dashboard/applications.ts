import type { SQLInputValue } from "node:sqlite";
import { REASON_CODE_LABELS, type ReasonCode } from "@/core/rules/codes";
import { localDayRange } from "@/core/time";
import { canMarkAppliedByOwner, userTargets } from "@/core/status";
import {
  ACTOR_LABELS,
  APPLICATION_STATUS_LABELS,
  DECISION_LABELS,
  STATUS_REASON_LABELS,
  isApplicationStatus,
  type Actor,
  type ApplicationStatus,
  type Decision,
} from "@/core/status-values";
import { isUncertainSubmit } from "@/io/applications/transitions";
import { DASHBOARD_TIME_ZONE } from "@/io/dashboard/overview";
import { existingFiles, type ApplicationFileName } from "@/io/dashboard/files";
import {
  getApplication,
  getJob,
  latestEvaluation,
  listBlockedItems,
  listStatusEvents,
  num,
  numOrNull,
  str,
  strOrNull,
  type Application,
  type BlockedItem,
  type Db,
  type Job,
} from "@/io/db/repo";

export const PAGE_SIZE = 50;

export interface ApplicationFilters {
  statuses?: readonly string[];
  site?: string;
  /** Local dates, YYYY-MM-DD, inclusive. */
  from?: string;
  to?: string;
  q?: string;
  /** 1-based. */
  page?: number;
}

export interface ApplicationListRow {
  id: number;
  company: string;
  title: string;
  site: string;
  status: ApplicationStatus;
  statusLabel: string;
  statusReason: string | null;
  score: number | null;
  /** submitted_at when the application was sent, else when it was created. */
  date: string;
}

export interface ApplicationList {
  rows: ApplicationListRow[];
  total: number;
  page: number;
  pageCount: number;
  pageSize: number;
  /** Sites present in the profile's applications, for the filter bar. */
  sites: string[];
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Start of the local day `date` (YYYY-MM-DD) as a UTC instant, or null when it is not a real date. */
function dayStart(date: string, timeZone: string): Date | null {
  if (!DATE_RE.test(date)) return null;
  const noon = new Date(`${date}T12:00:00.000Z`);
  if (Number.isNaN(noon.getTime()) || noon.toISOString().slice(0, 10) !== date) return null;
  return localDayRange(noon, timeZone).start;
}

function dayEnd(date: string, timeZone: string): Date | null {
  if (!DATE_RE.test(date)) return null;
  const noon = new Date(`${date}T12:00:00.000Z`);
  if (Number.isNaN(noon.getTime()) || noon.toISOString().slice(0, 10) !== date) return null;
  return localDayRange(noon, timeZone).end;
}

function likeEscape(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export function listApplications(
  db: Db,
  profile: string,
  filters: ApplicationFilters = {},
  opts: { timeZone?: string } = {},
): ApplicationList {
  const timeZone = opts.timeZone ?? DASHBOARD_TIME_ZONE;
  const where: string[] = ["a.profile = :profile"];
  const params: Record<string, SQLInputValue> = { profile };

  const statuses = (filters.statuses ?? []).filter(isApplicationStatus);
  if (statuses.length > 0) {
    where.push(`a.status IN (${statuses.map((_, i) => `:st${i}`).join(", ")})`);
    statuses.forEach((s, i) => (params[`st${i}`] = s));
  }
  const site = filters.site?.trim();
  if (site) {
    where.push("COALESCE(a.apply_site, j.source_site) = :site");
    params.site = site;
  }
  const from = filters.from ? dayStart(filters.from, timeZone) : null;
  if (from) {
    where.push("COALESCE(a.submitted_at, a.created_at) >= :from");
    params.from = from.toISOString();
  }
  const to = filters.to ? dayEnd(filters.to, timeZone) : null;
  if (to) {
    where.push("COALESCE(a.submitted_at, a.created_at) < :to");
    params.to = to.toISOString();
  }
  const q = filters.q?.trim();
  if (q) {
    where.push(
      `(j.company LIKE :q ESCAPE '\\' OR j.title LIKE :q ESCAPE '\\' OR j.company_norm LIKE :qn ESCAPE '\\' OR j.title_norm LIKE :qn ESCAPE '\\')`,
    );
    params.q = `%${likeEscape(q)}%`;
    params.qn = `%${likeEscape(q.toLowerCase())}%`;
  }

  const from_ = "FROM applications a JOIN jobs j ON j.id = a.job_id AND j.profile = a.profile";
  const whereSql = where.join(" AND ");
  const total = num(db.prepare(`SELECT COUNT(*) AS n ${from_} WHERE ${whereSql}`).get(params)!, "n");
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(Math.max(1, Math.trunc(filters.page ?? 1) || 1), pageCount);

  const rows = db
    .prepare(
      `SELECT a.id, a.status, a.status_reason, COALESCE(a.submitted_at, a.created_at) AS date,
              COALESCE(a.apply_site, j.source_site) AS site, j.company, j.title,
              (SELECT e.score FROM evaluations e WHERE e.job_id = a.job_id AND e.profile = a.profile
                 ORDER BY e.id DESC LIMIT 1) AS score
       ${from_} WHERE ${whereSql}
       ORDER BY date DESC, a.id DESC LIMIT :limit OFFSET :offset`,
    )
    .all({ ...params, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE })
    .map((r) => {
      const status = str(r, "status") as ApplicationStatus;
      return {
        id: num(r, "id"),
        company: str(r, "company"),
        title: str(r, "title"),
        site: str(r, "site"),
        status,
        statusLabel: APPLICATION_STATUS_LABELS[status],
        statusReason: strOrNull(r, "status_reason"),
        score: numOrNull(r, "score"),
        date: str(r, "date"),
      };
    });

  const sites = db
    .prepare(
      `SELECT DISTINCT COALESCE(a.apply_site, j.source_site) AS site ${from_}
       WHERE a.profile = :profile ORDER BY site`,
    )
    .all({ profile })
    .map((r) => str(r, "site"));

  return { rows, total, page, pageCount, pageSize: PAGE_SIZE, sites };
}

// ---------------------------------------------------------------------------------------------
// Detail

export interface HistoryEntry {
  id: number;
  at: string;
  from: ApplicationStatus | null;
  to: ApplicationStatus;
  fromLabel: string | null;
  toLabel: string;
  by: Actor;
  byLabel: string;
  reason: string | null;
  reasonLabel: string | null;
}

export interface EvaluationView {
  decision: Decision;
  decisionLabel: string;
  score: number | null;
  scoreReasons: string | null;
  reasonCodes: { code: string; label: string }[];
  createdAt: string;
}

export interface ApplicationDetail {
  application: Application;
  job: Job;
  statusLabel: string;
  statusReasonLabel: string | null;
  evaluation: EvaluationView | null;
  history: HistoryEntry[];
  /** Open and resolved blocked items of this application. */
  blocked: BlockedItem[];
  files: Record<ApplicationFileName, boolean>;
  /** Statuses the owner may set from here (state machine decides). */
  targets: { status: ApplicationStatus; label: string }[];
  /** Blocked after the submit was pressed: the owner decides between the three resolutions. */
  uncertainSubmit: boolean;
  /** Offer "Kendim başvurdum" (markAppliedByOwner). */
  canMarkApplied: boolean;
}

export function reasonLabel(reason: string | null): string | null {
  if (!reason) return null;
  return (
    (STATUS_REASON_LABELS as Record<string, string>)[reason] ??
    (REASON_CODE_LABELS as Record<string, string>)[reason] ??
    reason
  );
}

export function loadApplicationDetail(db: Db, profile: string, id: number): ApplicationDetail | null {
  const application = getApplication(db, profile, id);
  if (!application) return null;
  const job = getJob(db, profile, application.jobId);
  if (!job) return null;
  const ev = latestEvaluation(db, profile, application.jobId);
  const history = listStatusEvents(db, profile, id)
    .map<HistoryEntry>((e) => ({
      id: e.id,
      at: e.createdAt,
      from: e.fromStatus,
      to: e.toStatus,
      fromLabel: e.fromStatus ? APPLICATION_STATUS_LABELS[e.fromStatus] : null,
      toLabel: APPLICATION_STATUS_LABELS[e.toStatus],
      by: e.by,
      byLabel: ACTOR_LABELS[e.by],
      reason: e.reason,
      reasonLabel: reasonLabel(e.reason),
    }))
    .reverse();
  const canMarkApplied = canMarkAppliedByOwner(application.status);
  // Blocked rows have their own choices; `applied` has its own button where the owner can apply by hand.
  const targets = application.status === "blocked" ? [] : userTargets(application.status).filter((s) => !(canMarkApplied && s === "applied"));
  return {
    application,
    job,
    statusLabel: APPLICATION_STATUS_LABELS[application.status],
    statusReasonLabel: reasonLabel(application.statusReason),
    evaluation: ev
      ? {
          decision: ev.decision,
          decisionLabel: DECISION_LABELS[ev.decision],
          score: ev.score,
          scoreReasons: ev.scoreReasons,
          reasonCodes: ev.reasonCodes.map((code) => ({
            code,
            label: (REASON_CODE_LABELS as Record<string, string>)[code as ReasonCode] ?? code,
          })),
          createdAt: ev.createdAt,
        }
      : null,
    history,
    blocked: listBlockedItems(db, profile, { state: "all", applicationId: id }),
    files: existingFiles(profile, application.folder, application.cvPdfPath),
    targets: targets.map((status) => ({ status, label: APPLICATION_STATUS_LABELS[status] })),
    uncertainSubmit: isUncertainSubmit(db, application),
    canMarkApplied,
  };
}

