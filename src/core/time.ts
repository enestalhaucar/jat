/**
 * Local-day boundaries for "today" queries (daily limits, site closures). Pure, so core/limits.ts
 * can use it (moved here from src/io/db/repo/time.ts, which re-exports it). The database stores
 * UTC; a day is the profile owner's local calendar day in an IANA time zone. `now` is always
 * injected so tests can sit on either side of midnight.
 */

export interface DayRange {
  /** Local midnight that starts the day containing `now`, as a UTC instant. */
  start: Date;
  /** Local midnight that starts the next day (exclusive end). */
  end: Date;
}

/** The time zone of the machine running JAT (the owner's laptop). */
export function systemTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    // Throws RangeError for an unknown zone, which is what we want.
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(timeZone, f);
  }
  return f;
}

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function wallClock(at: Date, timeZone: string): WallClock {
  const parts: Partial<Record<string, number>> = {};
  for (const p of formatter(timeZone).formatToParts(at)) {
    if (p.type !== "literal") parts[p.type] = Number(p.value);
  }
  return {
    year: parts.year!,
    month: parts.month!,
    day: parts.day!,
    hour: parts.hour!,
    minute: parts.minute!,
    second: parts.second!,
  };
}

/** Offset of `timeZone` from UTC at instant `t`, in milliseconds (Istanbul: +3h). */
function offsetAt(t: number, timeZone: string): number {
  const w = wallClock(new Date(t), timeZone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return asUtc - Math.floor(t / 1000) * 1000;
}

/** UTC instant of local midnight on the given local calendar date (DST-safe). */
function localMidnight(year: number, month: number, day: number, timeZone: string): Date {
  const guess = Date.UTC(year, month - 1, day);
  const first = guess - offsetAt(guess, timeZone);
  const second = guess - offsetAt(first, timeZone);
  return new Date(second);
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** The local day written as YYYY-MM-DD; null when it is not a real calendar date. */
export function localDay(date: string, timeZone: string): DayRange | null {
  if (!DATE_RE.test(date)) return null;
  const noon = new Date(`${date}T12:00:00.000Z`);
  if (Number.isNaN(noon.getTime()) || noon.toISOString().slice(0, 10) !== date) return null;
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  return { start: localMidnight(year, month, day, timeZone), end: localMidnight(year, month, day + 1, timeZone) };
}

export function localDayRange(now: Date, timeZone: string): DayRange {
  const w = wallClock(now, timeZone);
  return {
    start: localMidnight(w.year, w.month, w.day, timeZone),
    // Date.UTC normalises day + 1 across month and year ends.
    end: localMidnight(w.year, w.month, w.day + 1, timeZone),
  };
}
