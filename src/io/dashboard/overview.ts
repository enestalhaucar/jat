import { statSync } from "node:fs";
import path from "node:path";
import { type SetupStep, setupSteps } from "@/core/profile/checklist";
import { PREFLIGHT_KV_KEY, type PreflightReport } from "@/core/profile/preflight";
import {
  APPLICATION_STATUSES,
  APPLICATION_STATUS_LABELS,
  type ApplicationStatus,
} from "@/core/status-values";
import {
  APPLIED_ELSEWHERE_SQL,
  countApplicationsToday,
  kvGet,
  latestRun,
  localDayRange,
  num,
  iso,
  type Db,
  type Run,
} from "@/io/db/repo";
import { profileDir } from "@/io/paths";
import { loadProfile } from "@/io/profile/load";
import { PROFILE_FILES } from "@/io/profile/names";
import type { RefreshedReport } from "@/io/profile/settings-form";
import { closedSites, type ClosedSite } from "@/io/runs";

/** The owner's day for "today" counts (RULES §9 uses the local day). */
export const DASHBOARD_TIME_ZONE = "Europe/Istanbul";

export interface TodayCounts {
  /** Real applications that entered `applying` or got `submitted_at` today (limit semantics). */
  applied: number;
  /** Applications that moved to kuyrukta / takıldı / atlandı today. */
  queued: number;
  blocked: number;
  skipped: number;
}

export interface StatusTotal {
  status: ApplicationStatus;
  label: string;
  count: number;
}

export type PreflightView =
  | { state: "never" }
  | { state: "ok"; checkedAt: string }
  | { state: "red"; checkedAt: string; problems: { message: string; file: string; path: string }[] };

export interface SetupView {
  /** "Başlamak için" steps, from the cached preflight. */
  steps: SetupStep[];
  /** The profile or the CV was changed after the last check: the steps may be out of date. */
  outdated: boolean;
}

export interface OverviewData {
  profile: string;
  today: TodayCounts;
  totals: StatusTotal[];
  totalApplications: number;
  /** Applications the owner sent before JAT; not in the totals. */
  appliedElsewhere: number;
  lastRun: Run | null;
  /** Sites the run leaves alone for the rest of today (RULES §9). */
  closedSites: ClosedSite[];
  preflight: PreflightView;
  setup: SetupView;
  /** profile.yaml limits.daily_total; null when the profile cannot be read. */
  dailyTotal: number | null;
}

function movedToday(db: Db, profile: string, status: ApplicationStatus, start: Date, end: Date): number {
  const row = db
    .prepare(
      `SELECT COUNT(DISTINCT application_id) AS n FROM status_events
       WHERE profile = :profile AND to_status = :status AND created_at >= :start AND created_at < :end`,
    )
    .get({ profile, status, start: iso(start), end: iso(end) })!;
  return num(row, "n");
}

/** What JAT found and did. What the owner sent before JAT is counted apart (countAppliedElsewhere). */
export function loadTotals(db: Db, profile: string): StatusTotal[] {
  const rows = db
    .prepare(`SELECT a.status AS status, COUNT(*) AS n FROM applications a WHERE a.profile = ? AND NOT ${APPLIED_ELSEWHERE_SQL} GROUP BY a.status`)
    .all(profile);
  const counts = new Map(rows.map((r) => [r.status as ApplicationStatus, num(r, "n")]));
  return APPLICATION_STATUSES.filter((s) => counts.has(s)).map((status) => ({
    status,
    label: APPLICATION_STATUS_LABELS[status],
    count: counts.get(status)!,
  }));
}

export function countAppliedElsewhere(db: Db, profile: string): number {
  return num(db.prepare(`SELECT COUNT(*) AS n FROM applications a WHERE a.profile = ? AND ${APPLIED_ELSEWHERE_SQL}`).get(profile)!, "n");
}

/** The cached preflight result (never runs checks). */
export function loadPreflightView(db: Db, profile: string): PreflightView {
  const entry = kvGet<PreflightReport>(db, profile, PREFLIGHT_KV_KEY);
  if (!entry) return { state: "never" };
  const report = entry.value;
  const checkedAt = report.checked_at ?? entry.updatedAt;
  if (report.ok) return { state: "ok", checkedAt };
  return {
    state: "red",
    checkedAt,
    problems: (report.problems ?? []).map((p) => ({ message: p.message_tr, file: p.file, path: p.path })),
  };
}

function changedAfter(profile: string, iso: string): boolean {
  const since = Date.parse(iso) + 5; // the stored time has whole milliseconds, file times do not
  return [...Object.values(PROFILE_FILES), path.join("cv", "main.tex"), path.join("cv", "source.pdf")].some((file) => {
    const stat = statSync(path.join(profileDir(profile), file), { throwIfNoEntry: false });
    return stat !== undefined && stat.mtimeMs > since;
  });
}

/** The setup checklist from the cached preflight; reads file times, never the checks. */
export function loadSetup(db: Db, profile: string): SetupView {
  const report = kvGet<RefreshedReport>(db, profile, PREFLIGHT_KV_KEY)?.value;
  const checkedAt = report && (report.fields_checked_at ?? report.checked_at);
  return { steps: setupSteps(report), outdated: checkedAt ? changedAfter(profile, checkedAt) : false };
}

/** limits.daily_total from the profile, or null when the profile does not load. */
export function readDailyTotal(profile: string): number | null {
  try {
    const result = loadProfile(profile);
    return result.ok ? result.data.profile.limits.daily_total : null;
  } catch {
    return null;
  }
}

export function loadOverview(
  db: Db,
  profile: string,
  opts: { now?: Date; timeZone?: string; dailyTotal?: number | null } = {},
): OverviewData {
  const now = opts.now ?? new Date();
  const timeZone = opts.timeZone ?? DASHBOARD_TIME_ZONE;
  const { start, end } = localDayRange(now, timeZone);
  const totals = loadTotals(db, profile);
  return {
    profile,
    today: {
      applied: countApplicationsToday(db, { profile, now, timeZone }),
      queued: movedToday(db, profile, "queued", start, end),
      blocked: movedToday(db, profile, "blocked", start, end),
      skipped: movedToday(db, profile, "skipped", start, end),
    },
    totals,
    totalApplications: totals.reduce((sum, t) => sum + t.count, 0),
    appliedElsewhere: countAppliedElsewhere(db, profile),
    lastRun: latestRun(db, profile) ?? null,
    closedSites: closedSites(db, profile, now),
    preflight: loadPreflightView(db, profile),
    setup: loadSetup(db, profile),
    dailyTotal: opts.dailyTotal === undefined ? readDailyTotal(profile) : opts.dailyTotal,
  };
}

/** The text the owner pastes into Claude Code (RULES §8: the command itself is the send approval). */
export function runCommandText(profile: string, dailyTotal: number | null): string {
  const limit = dailyTotal ?? "?";
  return `/jat-run ${profile} — bugün en fazla ${limit} başvuru, kriterlere uyanlara başvur ve gönder`;
}
