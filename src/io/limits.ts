import { DEFAULT_TIME_ZONE, type LimitsInput } from "@/core/limits";
import type { Profile } from "@/core/profile/schema";
import { siteDelayMinutes } from "@/core/sites";
import { localDayRange } from "@/core/time";
import { countApplicationsToday, listSiteEvents, type Db } from "@/io/db/repo";
import { loadProfileOrThrow } from "@/io/profile/load";

/**
 * Reads everything core/limits.ts checkLimits() needs from the database (RULES §9). Pure core +
 * this one reader: `jat limits check` (P9b) and the tests call checkLimits(limitsInputFor(...)).
 *
 * Site keys are compared verbatim: applications count by COALESCE(apply_site, jobs.source_site),
 * site events by site_events.site, the per-site limit by limits.per_site_per_day[site].
 */

export interface LimitsInputOptions {
  /** IANA zone of the local day; default DEFAULT_TIME_ZONE (Europe/Istanbul), as checkLimits. */
  tz?: string;
  /** The profile when the caller already loaded it; read from disk otherwise. */
  settings?: Profile;
  random?: () => number;
}

/**
 * Latest real submit attempt at `site` (entry into `applying` or submitted_at), any day: the
 * pacing delay (RULES §9, 2-6 minutes) runs across midnight too. Dry runs never count.
 */
export function lastSubmitAtSite(db: Db, profile: string, site: string): Date | null {
  const row = db
    .prepare(
      `SELECT MAX(at) AS at FROM (
         SELECT e.created_at AS at
         FROM status_events e
         JOIN applications a ON a.id = e.application_id AND a.profile = e.profile
         JOIN jobs j ON j.id = a.job_id AND j.profile = a.profile
         WHERE e.profile = :profile AND e.to_status = 'applying' AND a.mode = 'real'
           AND COALESCE(a.apply_site, j.source_site) = :site
         UNION ALL
         SELECT a.submitted_at AS at
         FROM applications a
         JOIN jobs j ON j.id = a.job_id AND j.profile = a.profile
         WHERE a.profile = :profile AND a.mode = 'real' AND a.submitted_at IS NOT NULL
           AND COALESCE(a.apply_site, j.source_site) = :site
       )`,
    )
    .get({ profile, site });
  const at = row?.at;
  return typeof at === "string" ? new Date(at) : null;
}

export function limitsInputFor(
  db: Db,
  profile: string,
  site: string,
  company_norm: string,
  now: Date,
  opts: LimitsInputOptions = {},
): LimitsInput {
  const tz = opts.tz ?? DEFAULT_TIME_ZONE;
  const settings = opts.settings ?? loadProfileOrThrow(profile).profile;
  const day = localDayRange(now, tz);
  const count = (extra: { site?: string; companyNorm?: string }) =>
    countApplicationsToday(db, { profile, now, timeZone: tz, ...extra });
  const input: LimitsInput = {
    now,
    tz,
    site,
    company_norm,
    limits: settings.limits,
    delay_minutes: siteDelayMinutes(settings, site),
    counts: {
      today_total: count({}),
      today_site: count({ site }),
      today_company: count({ companyNorm: company_norm }),
    },
    site_events_today: listSiteEvents(db, { profile, site, since: day.start, until: day.end }).map((e) => ({
      type: e.type,
      created_at: new Date(e.createdAt),
    })),
    last_submit_at_site: lastSubmitAtSite(db, profile, site),
  };
  if (opts.random) input.random = opts.random;
  return input;
}

