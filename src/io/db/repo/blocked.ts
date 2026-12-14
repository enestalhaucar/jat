import type { BlockedType } from "@/io/db/status-values";
import { insertedId, iso, num, numOrNull, str, strOrNull, type Db, type Row } from "./shared";

export interface BlockedItem {
  id: number;
  applicationId: number | null;
  jobId: number | null;
  profile: string;
  type: BlockedType;
  /** The question, the stop sign or what the owner has to do. */
  text: string | null;
  url: string | null;
  resolvedAt: string | null;
  resolution: string | null;
  createdAt: string;
}

export interface NewBlockedItem {
  profile: string;
  type: BlockedType;
  applicationId?: number | null;
  jobId?: number | null;
  text?: string | null;
  url?: string | null;
  now?: Date;
}

function toBlocked(row: Row): BlockedItem {
  return {
    id: num(row, "id"),
    applicationId: numOrNull(row, "application_id"),
    jobId: numOrNull(row, "job_id"),
    profile: str(row, "profile"),
    type: str(row, "type") as BlockedType,
    text: strOrNull(row, "text"),
    url: strOrNull(row, "url"),
    resolvedAt: strOrNull(row, "resolved_at"),
    resolution: strOrNull(row, "resolution"),
    createdAt: str(row, "created_at"),
  };
}

export function insertBlockedItem(db: Db, item: NewBlockedItem): BlockedItem {
  const result = db
    .prepare(
      `INSERT INTO blocked_items (application_id, job_id, profile, type, text, url, created_at)
       VALUES (:application_id, :job_id, :profile, :type, :text, :url, :created_at)`,
    )
    .run({
      application_id: item.applicationId ?? null,
      job_id: item.jobId ?? null,
      profile: item.profile,
      type: item.type,
      text: item.text ?? null,
      url: item.url ?? null,
      created_at: iso(item.now),
    });
  return getBlockedItem(db, item.profile, insertedId(result))!;
}

export function getBlockedItem(db: Db, profile: string, id: number): BlockedItem | undefined {
  const row = db.prepare("SELECT * FROM blocked_items WHERE profile = ? AND id = ?").get(profile, id);
  return row ? toBlocked(row) : undefined;
}

export interface ListBlockedOptions {
  /** Default: only unresolved. Pass `all` for history. */
  state?: "open" | "resolved" | "all";
  applicationId?: number;
}

/** Oldest first, so the owner answers in the order things got stuck. */
export function listBlockedItems(db: Db, profile: string, opts: ListBlockedOptions = {}): BlockedItem[] {
  const state = opts.state ?? "open";
  const stateSql =
    state === "open" ? " AND resolved_at IS NULL" : state === "resolved" ? " AND resolved_at IS NOT NULL" : "";
  return db
    .prepare(
      `SELECT * FROM blocked_items
       WHERE profile = :profile AND (:application_id IS NULL OR application_id = :application_id)${stateSql}
       ORDER BY created_at, id`,
    )
    .all({ profile, application_id: opts.applicationId ?? null })
    .map(toBlocked);
}

/** Marks an item resolved. Resolving twice keeps the first resolution and returns the row unchanged. */
export function resolveBlockedItem(
  db: Db,
  profile: string,
  id: number,
  resolution: string,
  now: Date = new Date(),
): BlockedItem {
  db.prepare(
    `UPDATE blocked_items SET resolved_at = :at, resolution = :resolution
     WHERE profile = :profile AND id = :id AND resolved_at IS NULL`,
  ).run({ at: iso(now), resolution, profile, id });
  const item = getBlockedItem(db, profile, id);
  if (!item) throw new Error(`Blocked item ${id} not found for profile ${profile}`);
  return item;
}
