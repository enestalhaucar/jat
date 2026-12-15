import { APPLICATION_STATUS_LABELS, MAIL_CLASS_LABELS, type ApplicationStatus, type MailClass } from "@/core/status-values";
import { iso, num, numOrNull, str, strOrNull, type Db, type Row } from "@/io/db/repo";
import { MAIL_CONNECTION_LABELS, isConnectionCode, type MailErrorCode } from "@/io/mail/errors";

/**
 * Read side of the Inbox page (RULES §12). The dashboard never classifies mail: it lists what the
 * agent stored, and the owner links unmatched mail by hand. Mail text is data: it is returned as
 * plain text, truncated, and the page renders it escaped with links as text.
 */

export const INBOX_PAGE_SIZE = 50;
/** Stored text shown per mail; the rest stays in the database. */
export const INBOX_TEXT_LIMIT = 20_000;
const DAY_MS = 24 * 60 * 60 * 1000;

export const INBOX_TABS = ["onemli", "tumu", "eslesmeyen", "siniflanmamis"] as const;
export type InboxTab = (typeof INBOX_TABS)[number];

export const INBOX_TAB_LABELS: Record<InboxTab, string> = {
  onemli: "Önemli",
  tumu: "Tümü",
  eslesmeyen: "Eşleşmeyen",
  siniflanmamis: "Sınıflanmamış",
};

/** Mail classes that stand out: interview, test / assignment, offer. */
export const IMPORTANT_CLASSES = ["interview", "assessment", "offer"] as const satisfies readonly MailClass[];

export function parseInboxTab(raw: string | undefined): InboxTab {
  return (INBOX_TABS as readonly string[]).includes(raw ?? "") ? (raw as InboxTab) : "onemli";
}

const IMPORTANT_SQL = `e.processed_at IS NOT NULL AND e.class IN ('interview', 'assessment', 'offer')`;

const TAB_WHERE: Record<InboxTab, string> = {
  onemli: IMPORTANT_SQL,
  tumu: "1 = 1",
  eslesmeyen: "e.processed_at IS NOT NULL AND e.application_id IS NULL",
  siniflanmamis: "e.processed_at IS NULL",
};

export interface InboxMail {
  id: number;
  from: string | null;
  subject: string | null;
  receivedAt: string;
  /** Stored text, plain, at most INBOX_TEXT_LIMIT characters. */
  text: string;
  textTruncated: boolean;
  class: MailClass | null;
  classLabel: string | null;
  important: boolean;
  /** Classified without a matched application: the owner can link it. */
  linkable: boolean;
  /** Matched: the owner can move it to another application if the match is wrong. */
  relinkable: boolean;
  /** The agent's note (e.g. "eşleşme kesin değil"). */
  note: string | null;
  confidence: number | null;
  application: { id: number; company: string; title: string; statusLabel: string } | null;
}

export interface InboxList {
  tab: InboxTab;
  rows: InboxMail[];
  total: number;
  page: number;
  pageCount: number;
  pageSize: number;
  counts: Record<InboxTab, number>;
}

export interface InboxFilters {
  tab?: InboxTab;
  /** 1-based. */
  page?: number;
}

function toMail(r: Row): InboxMail {
  const mailClass = strOrNull(r, "class") as MailClass | null;
  const rawText = strOrNull(r, "text") ?? "";
  const processed = strOrNull(r, "processed_at") !== null;
  const appId = numOrNull(r, "application_id");
  return {
    id: num(r, "id"),
    from: strOrNull(r, "from_addr"),
    subject: strOrNull(r, "subject"),
    receivedAt: str(r, "received_at"),
    text: rawText.length > INBOX_TEXT_LIMIT ? rawText.slice(0, INBOX_TEXT_LIMIT) : rawText,
    textTruncated: rawText.length > INBOX_TEXT_LIMIT,
    class: mailClass,
    classLabel: mailClass ? MAIL_CLASS_LABELS[mailClass] : null,
    important: mailClass !== null && (IMPORTANT_CLASSES as readonly string[]).includes(mailClass),
    linkable: processed && appId === null && mailClass !== null,
    relinkable: processed && appId !== null && mailClass !== null,
    note: strOrNull(r, "note"),
    confidence: numOrNull(r, "confidence"),
    application:
      appId === null
        ? null
        : {
            id: appId,
            company: strOrNull(r, "company") ?? "—",
            title: strOrNull(r, "job_title") ?? "—",
            statusLabel: APPLICATION_STATUS_LABELS[str(r, "app_status") as ApplicationStatus] ?? str(r, "app_status"),
          },
  };
}

const MAIL_FROM = `FROM emails e
  LEFT JOIN applications a ON a.id = e.application_id AND a.profile = e.profile
  LEFT JOIN jobs j ON j.id = a.job_id AND j.profile = a.profile`;

export function countInboxTabs(db: Db, profile: string): Record<InboxTab, number> {
  const out = {} as Record<InboxTab, number>;
  for (const tab of INBOX_TABS) {
    out[tab] = num(db.prepare(`SELECT COUNT(*) AS n FROM emails e WHERE e.profile = :profile AND ${TAB_WHERE[tab]}`).get({ profile })!, "n");
  }
  return out;
}

/** Newest first, 50 per page. */
export function listInbox(db: Db, profile: string, filters: InboxFilters = {}): InboxList {
  const tab = filters.tab ?? "onemli";
  const counts = countInboxTabs(db, profile);
  const total = counts[tab];
  const pageCount = Math.max(1, Math.ceil(total / INBOX_PAGE_SIZE));
  const page = Math.min(Math.max(1, Math.trunc(filters.page ?? 1) || 1), pageCount);
  const rows = db
    .prepare(
      `SELECT e.id, e.from_addr, e.subject, e.received_at, e.text, e.class, e.confidence, e.note, e.processed_at, e.application_id,
              j.company AS company, j.title AS job_title, a.status AS app_status
       ${MAIL_FROM}
       WHERE e.profile = :profile AND ${TAB_WHERE[tab]}
       ORDER BY e.received_at DESC, e.id DESC LIMIT :limit OFFSET :offset`,
    )
    .all({ profile, limit: INBOX_PAGE_SIZE, offset: (page - 1) * INBOX_PAGE_SIZE })
    .map(toMail);
  return { tab, rows, total, page, pageCount, pageSize: INBOX_PAGE_SIZE, counts };
}

/** One mail with its application, or null. */
export function loadInboxMail(db: Db, profile: string, id: number): InboxMail | null {
  const row = db
    .prepare(
      `SELECT e.id, e.from_addr, e.subject, e.received_at, e.text, e.class, e.confidence, e.note, e.processed_at, e.application_id,
              j.company AS company, j.title AS job_title, a.status AS app_status
       ${MAIL_FROM} WHERE e.profile = :profile AND e.id = :id`,
    )
    .get({ profile, id });
  return row ? toMail(row) : null;
}

/** Interview / test / offer mails received in the last `days` days (overview badge). */
export function countImportantRecent(db: Db, profile: string, now: Date, days = 7): number {
  const row = db
    .prepare(`SELECT COUNT(*) AS n FROM emails e WHERE e.profile = :profile AND ${IMPORTANT_SQL} AND e.received_at >= :since`)
    .get({ profile, since: iso(new Date(now.getTime() - days * DAY_MS)) })!;
  return num(row, "n");
}

// ---------------------------------------------------------------------------------------------
// Link form

export interface ApplicationChoice {
  id: number;
  label: string;
}

/** Recent applications for the link select: "company — title — status". */
export function recentApplicationChoices(db: Db, profile: string, limit = 100): ApplicationChoice[] {
  return db
    .prepare(
      `SELECT a.id, a.status, j.company, j.title FROM applications a JOIN jobs j ON j.id = a.job_id AND j.profile = a.profile
       WHERE a.profile = :profile ORDER BY a.updated_at DESC, a.id DESC LIMIT :limit`,
    )
    .all({ profile, limit })
    .map((r) => ({
      id: num(r, "id"),
      label: `${str(r, "company")} — ${str(r, "title")} — ${APPLICATION_STATUS_LABELS[str(r, "status") as ApplicationStatus] ?? str(r, "status")}`,
    }));
}

// ---------------------------------------------------------------------------------------------
// Sync strip

export interface MailSyncView {
  lastSyncedAt: string | null;
  /** Turkish text of the stored error code (never a secret: only the code is stored). */
  lastError: string | null;
}

export function loadMailSyncView(db: Db, profile: string): MailSyncView {
  const row = db.prepare("SELECT last_synced_at, last_error FROM mail_sync WHERE profile = ?").get(profile);
  const code = row ? strOrNull(row, "last_error") : null;
  return {
    lastSyncedAt: row ? strOrNull(row, "last_synced_at") : null,
    lastError: code === null ? null : isConnectionCode(code as MailErrorCode) ? MAIL_CONNECTION_LABELS[code as keyof typeof MAIL_CONNECTION_LABELS] : code,
  };
}
