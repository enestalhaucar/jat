import type { SiteEventType } from "@/io/db/status-values";
import { insertedId, iso, num, numOrNull, str, strOrNull, type Db, type Row } from "./shared";

export interface SiteEvent {
  id: number;
  profile: string;
  site: string;
  type: SiteEventType;
  detail: string | null;
  runId: number | null;
  createdAt: string;
}

export interface NewSiteEvent {
  profile: string;
  site: string;
  type: SiteEventType;
  detail?: string | null;
  runId?: number | null;
  now?: Date;
}

function toSiteEvent(row: Row): SiteEvent {
  return {
    id: num(row, "id"),
    profile: str(row, "profile"),
    site: str(row, "site"),
    type: str(row, "type") as SiteEventType,
    detail: strOrNull(row, "detail"),
    runId: numOrNull(row, "run_id"),
    createdAt: str(row, "created_at"),
  };
}

export function insertSiteEvent(db: Db, ev: NewSiteEvent): SiteEvent {
  const result = db
    .prepare(
      `INSERT INTO site_events (profile, site, type, detail, run_id, created_at)
       VALUES (:profile, :site, :type, :detail, :run_id, :created_at)`,
    )
    .run({
      profile: ev.profile,
      site: ev.site,
      type: ev.type,
      detail: ev.detail ?? null,
      run_id: ev.runId ?? null,
      created_at: iso(ev.now),
    });
  return toSiteEvent(db.prepare("SELECT * FROM site_events WHERE id = ?").get(insertedId(result))!);
}

export interface ListSiteEventsOptions {
  profile: string;
  /** Omit for every site (e.g. to compute all closures at run start). */
  site?: string;
  /** Inclusive lower bound; pass localDayRange(now, tz).start for "today". */
  since: Date;
  /** Exclusive upper bound. */
  until?: Date;
}

/** Events in time order (oldest first), the order the "3 in a row" rule reads them. */
export function listSiteEvents(db: Db, opts: ListSiteEventsOptions): SiteEvent[] {
  return db
    .prepare(
      `SELECT * FROM site_events
       WHERE profile = :profile AND (:site IS NULL OR site = :site)
         AND created_at >= :since AND (:until IS NULL OR created_at < :until)
       ORDER BY created_at, id`,
    )
    .all({
      profile: opts.profile,
      site: opts.site ?? null,
      since: iso(opts.since),
      until: opts.until ? iso(opts.until) : null,
    })
    .map(toSiteEvent);
}
