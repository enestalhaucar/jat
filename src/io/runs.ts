import { checkLimits, DEFAULT_TIME_ZONE, type LimitCode } from "@/core/limits";
import { type Profile, SITE_KEYS } from "@/core/profile/schema";
import { localDayRange } from "@/core/time";
import { countApplicationsToday, type Db, getRun, iso, listSiteEvents, num, type Run, type RunCounts, str } from "@/io/db/repo";
import { limitsInputFor } from "@/io/limits";

/** Reads for the run lifecycle (`jat run …`): counts, remaining quota, closed sites. */

/** A run by id alone; `run end <run_id>` does not name the profile. */
export function findRun(db: Db, id: number): Run | undefined {
  const row = db.prepare("SELECT profile FROM runs WHERE id = ?").get(id);
  return row ? getRun(db, str(row, "profile"), id) : undefined;
}

/**
 * Applications that entered each status between the run's start and `until`. The owner's own
 * dashboard changes in that window are not the run's work and are left out.
 */
export function runCounts(db: Db, run: Run, until: Date): RunCounts {
  const rows = db
    .prepare(
      `SELECT to_status, COUNT(DISTINCT application_id) AS n FROM status_events
       WHERE profile = :profile AND created_at >= :start AND created_at <= :until AND "by" <> 'user'
       GROUP BY to_status ORDER BY to_status`,
    )
    .all({ profile: run.profile, start: run.startedAt, until: iso(until) });
  return Object.fromEntries(rows.map((r) => [str(r, "to_status"), num(r, "n")]));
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
  code: LimitCode;
  reset_at: string;
}

/** Sites closed for the local day by a CAPTCHA, a block or repeated errors (RULES §9). */
export function closedSites(db: Db, profile: string, limits: Profile["limits"], now: Date): ClosedSite[] {
  const day = localDayRange(now, DEFAULT_TIME_ZONE);
  const sites = new Set(listSiteEvents(db, { profile, since: day.start, until: day.end }).map((e) => e.site));
  // checkLimits with limits that cannot be reached: only a closure can deny.
  const open: Profile["limits"] = {
    ...limits,
    daily_total: Infinity,
    per_site_per_day: { linkedin: Infinity, default: Infinity },
    per_company_per_day: Infinity,
  };
  const out: ClosedSite[] = [];
  for (const site of [...sites].sort()) {
    const r = checkLimits(limitsInputFor(db, profile, site, "", now, { limits: open }));
    if (!r.allowed) out.push({ site, code: r.code, reset_at: r.reset_at });
  }
  return out;
}

export interface Remaining {
  total: number;
  /** Enabled sites, plus `default`: the limit of any other site key (an ATS name). Closed sites are 0. */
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
  const closed = new Set(closedSites(db, run.profile, limits, now).map((c) => c.site));
  const per_site: Record<string, number> = {};
  for (const site of SITE_KEYS) {
    if (!profile.sites[site]) continue;
    const limit = limits.per_site_per_day[site] ?? limits.per_site_per_day.default;
    per_site[site] = closed.has(site) ? 0 : Math.max(0, Math.min(total, limit - count(site)));
  }
  per_site.default = Math.min(total, limits.per_site_per_day.default);
  return { total, per_site };
}
