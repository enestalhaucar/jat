import type { Profile } from "@/core/profile/schema";
import { siteDailyLimit } from "@/core/sites";
import type { SiteEventType } from "@/core/status-values";
import { localDayRange } from "@/core/time";

/**
 * Daily limits, site closing and pacing (RULES §9). Pure: counts and events are passed in. Counts
 * are real applications only (the caller excludes dry runs); events are for the same site.
 */

export interface SiteEventInput {
  type: SiteEventType;
  created_at: Date;
}

export type LimitCode =
  | "DAILY_TOTAL_REACHED"
  | "SITE_CLOSED_CAPTCHA"
  | "SITE_CLOSED_ERRORS"
  | "SITE_DAILY_REACHED"
  | "COMPANY_DAILY_REACHED";

export interface LimitsInput {
  now: Date;
  /** IANA time zone of the profile owner; default Europe/Istanbul. */
  tz?: string;
  site: string;
  company_norm: string;
  limits: Profile["limits"];
  /** [min, max] minutes between two applications at this site: core/sites.ts siteDelayMinutes(). */
  delay_minutes: readonly [number, number];
  counts: { today_total: number; today_site: number; today_company: number };
  site_events_today: SiteEventInput[];
  last_submit_at_site: Date | null;
  /** Uniform [0,1) source; injectable for tests. */
  random?: () => number;
}

export type LimitsResult =
  | { allowed: true; wait_seconds: number; delay_seconds: number }
  | {
      allowed: false;
      code: LimitCode;
      reset_at: string;
      /** With DAILY_TOTAL_REACHED: the site is closed as well, which the total alone would hide. */
      site_closed?: { code: SiteClosure["code"]; reset_at: string };
    };

export const DEFAULT_TIME_ZONE = "Europe/Istanbul";
const CONSECUTIVE_ERRORS_TO_CLOSE = 3;

/** The event that completed a streak of errors with no `ok` in between. */
function closingError(ordered: SiteEventInput[]): SiteEventInput | undefined {
  let streak = 0;
  for (const e of ordered) {
    if (e.type === "error") {
      streak += 1;
      if (streak >= CONSECUTIVE_ERRORS_TO_CLOSE) return e;
    } else if (e.type === "ok") {
      streak = 0;
    }
  }
  return undefined;
}

export interface SiteClosure {
  code: "SITE_CLOSED_CAPTCHA" | "SITE_CLOSED_ERRORS";
  /** When the event that closed the site happened. */
  closed_at: Date;
  /**
   * RULES §9 lets the owner solve a CAPTCHA and continue the same day. A block page or repeated
   * errors leave the site closed until tomorrow.
   */
  reopenable: boolean;
}

/**
 * Why a site is closed, from one local day's events at that site; null when it is open. Events up
 * to and including the latest `reopened` no longer count, so a new CAPTCHA closes the site again.
 */
export function siteClosure(events: readonly SiteEventInput[]): SiteClosure | null {
  const ordered = [...events].sort((a, b) => a.created_at.getTime() - b.created_at.getTime()); // stable: ties keep insert order
  const counted = ordered.slice(ordered.findLastIndex((e) => e.type === "reopened") + 1);
  const wall = counted.find((e) => e.type === "captcha" || e.type === "block");
  const error = closingError(counted);
  if (wall) {
    const reopenable = !error && !counted.some((e) => e.type === "block");
    return { code: "SITE_CLOSED_CAPTCHA", closed_at: wall.created_at, reopenable };
  }
  return error ? { code: "SITE_CLOSED_ERRORS", closed_at: error.created_at, reopenable: false } : null;
}

export function checkLimits(input: LimitsInput): LimitsResult {
  const { now, limits, counts } = input;
  const tz = input.tz ?? DEFAULT_TIME_ZONE;
  const day = localDayRange(now, tz);
  const reset_at = day.end.toISOString();
  const deny = (code: LimitCode): Extract<LimitsResult, { allowed: false }> => ({ allowed: false, code, reset_at });

  const events = input.site_events_today.filter(
    (e) => e.created_at.getTime() >= day.start.getTime() && e.created_at.getTime() < day.end.getTime(),
  );
  const siteLimit = siteDailyLimit(limits, input.site);

  const closure = siteClosure(events);
  if (counts.today_total >= limits.daily_total) {
    const denial = deny("DAILY_TOTAL_REACHED");
    return closure ? { ...denial, site_closed: { code: closure.code, reset_at } } : denial;
  }
  if (closure) return deny(closure.code);
  if (counts.today_site >= siteLimit) return deny("SITE_DAILY_REACHED");
  if (counts.today_company >= limits.per_company_per_day) return deny("COMPANY_DAILY_REACHED");

  const [minMinutes, maxMinutes] = input.delay_minutes;
  const random = input.random ?? Math.random;
  const delayMinutes = minMinutes + random() * (maxMinutes - minMinutes);
  const delay_seconds = Math.round(delayMinutes * 60);
  const wait_seconds = input.last_submit_at_site
    ? Math.max(0, Math.floor((input.last_submit_at_site.getTime() + delay_seconds * 1000 - now.getTime()) / 1000))
    : 0;
  return { allowed: true, wait_seconds, delay_seconds };
}
