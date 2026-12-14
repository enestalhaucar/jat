import type { ExtractedJob, RequiredTimezone } from "@/core/job/extracted";
import type { Profile } from "@/core/profile/schema";
import { fail, type FilterResult, pass, unknown } from "./codes";
import { effectiveWorkType } from "./location";

/**
 * Mandatory working hours of remote jobs (RULES §3.3, `location.timezone_max_offset`).
 *
 * Base: Europe/Istanbul (UTC+3 all year; JAT profiles live in Turkey). The distance between the
 * posting's offset and the base is measured around the clock (Tokyo +9 → 6 h, Los Angeles −7 →
 * 10 h). `timezone_max_offset` is how many hours the person is willing to shift a working day:
 *   shift = max(0, distance − (WORKDAY_HOURS − overlap_hours))
 * Without overlap_hours the whole day must overlap, so shift = distance. Shift above the limit →
 * TIMEZONE_TOO_FAR. Onsite and hybrid jobs are not checked (work happens in local hours).
 */

export const BASE_TIMEZONE = "Europe/Istanbul";
export const WORKDAY_HOURS = 8;

/** Abbreviations with a fixed offset (the DST variant is its own abbreviation). */
const FIXED_OFFSETS: Record<string, number> = {
  UTC: 0, GMT: 0, Z: 0, WET: 0, WEST: 1, BST: 1, CET: 1, CEST: 2, EET: 2, EEST: 3, TRT: 3, MSK: 3,
  PST: -8, PDT: -7, MST: -7, MDT: -6, CST: -6, CDT: -5, EST: -5, EDT: -4, AKST: -9, AKDT: -8, HST: -10,
  GST: 4, PKT: 5, SGT: 8, HKT: 8, JST: 9, KST: 9, AEST: 10, AEDT: 11, NZST: 12, NZDT: 13,
};

/** Season-dependent names → IANA zone, resolved at `now`. */
const GENERIC_ZONES: Record<string, string> = {
  PT: "America/Los_Angeles", PACIFIC: "America/Los_Angeles", "PACIFIC TIME": "America/Los_Angeles",
  MT: "America/Denver", MOUNTAIN: "America/Denver", "MOUNTAIN TIME": "America/Denver",
  CT: "America/Chicago", CENTRAL: "America/Chicago", "CENTRAL TIME": "America/Chicago",
  ET: "America/New_York", EASTERN: "America/New_York", "EASTERN TIME": "America/New_York",
  UK: "Europe/London", "UK TIME": "Europe/London",
  "CENTRAL EUROPEAN TIME": "Europe/Berlin", "CET/CEST": "Europe/Berlin",
};

/** Offset of an IANA zone at `now`, in hours; null for an unknown zone. */
export function ianaOffsetHours(zone: string, now: Date): number | null {
  let name: string | undefined;
  try {
    name = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" })
      .formatToParts(now)
      .find((p) => p.type === "timeZoneName")?.value;
  } catch {
    return null;
  }
  if (name === undefined) return null;
  if (name === "GMT") return 0;
  const m = /^GMT([+-])(\d{2}):(\d{2})$/.exec(name);
  if (!m) return null;
  const hours = Number(m[2]) + Number(m[3]) / 60;
  return m[1] === "-" ? -hours : hours;
}

/** "UTC-8", "GMT+05:30", "+03:00", "PST", "PT", "America/Los_Angeles" → hours from UTC; null if unknown. */
export function parseTimezone(tz: string, now: Date): number | null {
  const raw = tz.trim();
  const upper = raw.toUpperCase();
  const offset = /^(?:UTC|GMT)?\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?$/.exec(upper);
  if (offset) {
    const hours = Number(offset[2]) + Number(offset[3] ?? 0) / 60;
    return offset[1] === "-" ? -hours : hours;
  }
  if (upper in FIXED_OFFSETS) return FIXED_OFFSETS[upper] ?? null;
  const generic = GENERIC_ZONES[upper];
  if (generic) return ianaOffsetHours(generic, now);
  return raw.includes("/") ? ianaOffsetHours(raw, now) : null;
}

/** Hours between two UTC offsets, the short way around the clock (0-12). */
export function offsetDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 24;
  return Math.min(d, 24 - d);
}

/** Hours the person must shift their day to meet the requirement; null when the zone is unknown. */
export function requiredShift(req: RequiredTimezone, now: Date): number | null {
  const offset = req.utc_offset_hours ?? (req.tz ? parseTimezone(req.tz, now) : null);
  if (offset === null) return null;
  const base = ianaOffsetHours(BASE_TIMEZONE, now) ?? 3;
  const distance = offsetDistance(offset, base);
  const overlap = req.overlap_hours ?? WORKDAY_HOURS;
  return Math.max(0, distance - Math.max(0, WORKDAY_HOURS - overlap));
}

export function timezoneFilter(
  job: Pick<ExtractedJob, "required_timezone" | "remote_type" | "location">,
  profile: Profile,
  now: Date,
): FilterResult {
  const workType = effectiveWorkType(job);
  if (workType === "onsite" || workType === "hybrid") return pass("timezone", "TIMEZONE_NOT_APPLICABLE");
  const req = job.required_timezone;
  if (req === "none") return pass("timezone", "TIMEZONE_NOT_REQUIRED");
  if (req === null) return unknown("timezone", "TIMEZONE_UNKNOWN");
  const shift = requiredShift(req, now);
  const detail = req.tz ?? `UTC${(req.utc_offset_hours ?? 0) >= 0 ? "+" : ""}${req.utc_offset_hours ?? 0}`;
  if (shift === null) return unknown("timezone", "TIMEZONE_UNKNOWN", detail);
  return shift > profile.location.timezone_max_offset
    ? fail("timezone", "TIMEZONE_TOO_FAR", detail)
    : pass("timezone", "TIMEZONE_OK", detail);
}
