import type { Profile } from "@/core/profile/schema";
import { localDayRange } from "@/io/db/repo/time";

/**
 * Daily limits, site closing and pacing (RULES §9). Pure: counts and events are passed in. Counts
 * are real applications only (the caller excludes dry runs); events are for the same site.
 */

export type SiteEventType = "captcha" | "error" | "block" | "ok";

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
  counts: { today_total: number; today_site: number; today_company: number };
  site_events_today: SiteEventInput[];
  last_submit_at_site: Date | null;
  /** Uniform [0,1) source; injectable for tests. */
  random?: () => number;
}

export type LimitsResult =
  | { allowed: true; wait_seconds: number; delay_seconds: number }
  | { allowed: false; code: LimitCode; reset_at: string };

export const DEFAULT_TIME_ZONE = "Europe/Istanbul";
const CONSECUTIVE_ERRORS_TO_CLOSE = 3;

function closedByErrors(events: SiteEventInput[]): boolean {
  const ordered = [...events].sort((a, b) => a.created_at.getTime() - b.created_at.getTime());
  let streak = 0;
  for (const e of ordered) {
    if (e.type === "error") {
      streak += 1;
      if (streak >= CONSECUTIVE_ERRORS_TO_CLOSE) return true;
    } else if (e.type === "ok") {
      streak = 0;
    }
  }
  return false;
}

export function checkLimits(input: LimitsInput): LimitsResult {
  const { now, limits, counts } = input;
  const tz = input.tz ?? DEFAULT_TIME_ZONE;
  const day = localDayRange(now, tz);
  const deny = (code: LimitCode): LimitsResult => ({ allowed: false, code, reset_at: day.end.toISOString() });

  const events = input.site_events_today.filter(
    (e) => e.created_at.getTime() >= day.start.getTime() && e.created_at.getTime() < day.end.getTime(),
  );
  const siteLimit = limits.per_site_per_day[input.site] ?? limits.per_site_per_day.default;

  if (counts.today_total >= limits.daily_total) return deny("DAILY_TOTAL_REACHED");
  if (events.some((e) => e.type === "captcha" || e.type === "block")) return deny("SITE_CLOSED_CAPTCHA");
  if (closedByErrors(events)) return deny("SITE_CLOSED_ERRORS");
  if (counts.today_site >= siteLimit) return deny("SITE_DAILY_REACHED");
  if (counts.today_company >= limits.per_company_per_day) return deny("COMPANY_DAILY_REACHED");

  const [minMinutes, maxMinutes] = limits.same_site_delay_minutes;
  const random = input.random ?? Math.random;
  const delayMinutes = minMinutes + random() * (maxMinutes - minMinutes);
  const delay_seconds = Math.round(delayMinutes * 60);
  const wait_seconds = input.last_submit_at_site
    ? Math.max(0, Math.floor((input.last_submit_at_site.getTime() + delay_seconds * 1000 - now.getTime()) / 1000))
    : 0;
  return { allowed: true, wait_seconds, delay_seconds };
}
