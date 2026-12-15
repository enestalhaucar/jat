import { DEFAULT_TIME_ZONE, type SiteClosure, siteClosure } from "@/core/limits";
import { type Profile, SITE_KEYS } from "@/core/profile/schema";
import { siteDailyLimit } from "@/core/sites";
import { APPLIED_ELSEWHERE, type SiteEventType, type StatusReason } from "@/core/status-values";
import { localDayRange } from "@/core/time";
import { easyApplyRefusal } from "@/io/cv/linkedin";
import {
  countApplicationsToday,
  type Db,
  fromJson,
  getRun,
  iso,
  listSiteEvents,
  num,
  type Run,
  type RunCounts,
  str,
  strOrNull,
} from "@/io/db/repo";

/** Reads for the run lifecycle (`jat run …`): counts, remaining quota, closed sites. */

/** A run by id alone; `run end <run_id>` does not name the profile. */
export function findRun(db: Db, id: number): Run | undefined {
  const row = db.prepare("SELECT profile FROM runs WHERE id = ?").get(id);
  return row ? getRun(db, str(row, "profile"), id) : undefined;
}

/**
 * Applications that entered each status between the run's start and `until`. The owner's own
 * dashboard changes in that window are not the run's work and are left out, and so is what the run
 * only recorded as applied to by the owner (appliedElsewhereIn).
 */
export function runCounts(db: Db, run: Run, until: Date): RunCounts {
  const rows = db
    .prepare(
      `SELECT to_status, COUNT(DISTINCT application_id) AS n FROM status_events
       WHERE profile = :profile AND created_at >= :start AND created_at <= :until AND "by" <> 'user' AND reason IS NOT :elsewhere
       GROUP BY to_status ORDER BY to_status`,
    )
    .all({ profile: run.profile, start: run.startedAt, until: iso(until), elsewhere: APPLIED_ELSEWHERE });
  return Object.fromEntries(rows.map((r) => [str(r, "to_status"), num(r, "n")]));
}

/** Jobs the run found already applied to on the site and recorded (`job applied-elsewhere`). */
export function appliedElsewhereIn(db: Db, run: Run, until: Date): number {
  const row = db
    .prepare(
      `SELECT COUNT(DISTINCT application_id) AS n FROM status_events
       WHERE profile = :profile AND created_at >= :start AND created_at <= :until AND reason = :elsewhere`,
    )
    .get({ profile: run.profile, start: run.startedAt, until: iso(until), elsewhere: APPLIED_ELSEWHERE })!;
  return num(row, "n");
}

const SCORE_SKIP: StatusReason = "SCORE_SKIP";

/**
 * Why the applications counted as `skipped` in the run were skipped: the codes of the evaluation
 * for a SCORE_SKIP, otherwise the status reason. A posting that failed several filters counts once
 * under each, so the numbers can add up to more than counts.skipped. Most frequent first.
 */
export function skipReasons(db: Db, run: Run, until: Date): Record<string, number> {
  const rows = db
    .prepare(
      `SELECT s.reason,
              (SELECT e.reason_codes_json FROM evaluations e
               WHERE e.job_id = a.job_id AND e.profile = a.profile AND e.decision = 'skip' AND e.created_at <= s.created_at
               ORDER BY e.id DESC LIMIT 1) AS codes
       FROM status_events s JOIN applications a ON a.id = s.application_id AND a.profile = s.profile
       WHERE s.id IN (SELECT MAX(id) FROM status_events
                      WHERE profile = :profile AND to_status = 'skipped' AND "by" <> 'user'
                        AND created_at >= :start AND created_at <= :until
                      GROUP BY application_id)`,
    )
    .all({ profile: run.profile, start: run.startedAt, until: iso(until) });
  const counts = new Map<string, number>();
  for (const row of rows) {
    const reason = strOrNull(row, "reason") ?? SCORE_SKIP;
    const json = reason === SCORE_SKIP ? strOrNull(row, "codes") : null;
    const codes = new Set(json === null ? [] : fromJson<string[]>(json));
    for (const code of codes.size > 0 ? codes : [reason]) counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  return Object.fromEntries([...counts].sort(([a, n], [b, m]) => m - n || a.localeCompare(b)));
}

/** Real submit attempts since the run started; what `--max` limits. */
export function runAttempts(db: Db, run: Run): number {
  const row = db
    .prepare(
      `SELECT COUNT(DISTINCT application_id) AS n FROM status_events
       WHERE profile = :profile AND to_status = 'applying' AND created_at >= :start`,
    )
    .get({ profile: run.profile, start: run.startedAt })!;
  return num(row, "n");
}

export interface ClosedSite {
  site: string;
  code: SiteClosure["code"];
  reset_at: string;
  closed_at: string;
  /** The owner may open it again today from the dashboard (a CAPTCHA they solved themselves). */
  reopenable: boolean;
}

/** Sites closed for the local day by a CAPTCHA, a block or repeated errors (RULES §9), by site key. */
export function closedSites(db: Db, profile: string, now: Date): ClosedSite[] {
  const day = localDayRange(now, DEFAULT_TIME_ZONE);
  const bySite = new Map<string, { type: SiteEventType; created_at: Date }[]>();
  for (const e of listSiteEvents(db, { profile, since: day.start, until: day.end })) {
    const events = bySite.get(e.site) ?? [];
    events.push({ type: e.type, created_at: new Date(e.createdAt) });
    bySite.set(e.site, events);
  }
  const out: ClosedSite[] = [];
  for (const site of [...bySite.keys()].sort()) {
    const closure = siteClosure(bySite.get(site)!);
    if (!closure) continue;
    const { code, closed_at, reopenable } = closure;
    out.push({ site, code, reset_at: day.end.toISOString(), closed_at: closed_at.toISOString(), reopenable });
  }
  return out;
}

/**
 * Real submit attempts of the local day, uncertain ones included: what "at most N today" in the
 * owner's command is compared with, and what the daily limit counts.
 */
export function todayTotal(db: Db, profile: string, now: Date): number {
  return countApplicationsToday(db, { profile, now, timeZone: DEFAULT_TIME_ZONE });
}

export interface Remaining {
  total: number;
  /** Enabled sites, plus `default`: the limit of any other site key (an ATS name). Closed sites are 0, and LinkedIn while nothing may be sent there. */
  per_site: Record<string, number>;
}

/**
 * What the run may still do: the daily quota capped by the run's `--max`. Dry runs do not use the
 * quota (RULES §8), so only `--max` and the closed sites limit them.
 */
export function remainingFor(db: Db, run: Run, profile: Profile, now: Date): Remaining {
  const { limits } = profile;
  const dry = run.mode === "dry";
  const count = (site?: string) =>
    dry ? 0 : countApplicationsToday(db, { profile: run.profile, now, timeZone: DEFAULT_TIME_ZONE, site });
  const runLeft = run.maxApplications === null ? Infinity : run.maxApplications - (dry ? 0 : runAttempts(db, run));
  const total = Math.max(0, Math.min(limits.daily_total - count(), runLeft));
  const closed = new Set(closedSites(db, run.profile, now).map((c) => c.site));
  const per_site: Record<string, number> = {};
  for (const site of SITE_KEYS) {
    if (!profile.sites[site]) continue;
    const limit = siteDailyLimit(limits, site);
    const refused = closed.has(site) || (site === "linkedin" && easyApplyRefusal(db, run.profile, profile) !== null);
    per_site[site] = refused ? 0 : Math.max(0, Math.min(total, limit - count(site)));
  }
  per_site.default = Math.min(total, limits.per_site_per_day.default);
  return { total, per_site };
}
