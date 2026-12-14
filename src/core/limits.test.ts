import { describe, expect, it } from "vitest";
import { checkLimits, type LimitsInput, type SiteEventInput } from "@/core/limits";

const limits: LimitsInput["limits"] = {
  daily_total: 15,
  per_site_per_day: { linkedin: 8, default: 10 },
  per_company_per_day: 2,
  same_site_delay_minutes: [2, 6],
};

// 2026-12-14 12:00 Istanbul (UTC+3)
const NOW = new Date("2026-12-14T09:00:00Z");

function input(over: Partial<LimitsInput> = {}): LimitsInput {
  return {
    now: NOW,
    tz: "Europe/Istanbul",
    site: "indeed",
    company_norm: "acme",
    limits,
    counts: { today_total: 0, today_site: 0, today_company: 0 },
    site_events_today: [],
    last_submit_at_site: null,
    random: () => 0,
    ...over,
  };
}

function ev(type: SiteEventInput["type"], minute: number): SiteEventInput {
  return { type, created_at: new Date(Date.UTC(2026, 11, 14, 6, minute)) };
}

describe("checkLimits", () => {
  it("allows when nothing is reached", () => {
    expect(checkLimits(input())).toEqual({ allowed: true, wait_seconds: 0, delay_seconds: 120 });
  });

  it("stops at the daily total", () => {
    const r = checkLimits(input({ counts: { today_total: 15, today_site: 0, today_company: 0 } }));
    expect(r).toMatchObject({ allowed: false, code: "DAILY_TOTAL_REACHED" });
  });

  it("LinkedIn uses its own limit of 8", () => {
    const counts = { today_total: 8, today_site: 8, today_company: 0 };
    expect(checkLimits(input({ site: "linkedin", counts }))).toMatchObject({ code: "SITE_DAILY_REACHED" });
    expect(checkLimits(input({ site: "indeed", counts }))).toMatchObject({ allowed: true });
  });

  it("other sites use the default of 10", () => {
    const counts = { today_total: 10, today_site: 10, today_company: 0 };
    expect(checkLimits(input({ site: "indeed", counts }))).toMatchObject({ code: "SITE_DAILY_REACHED" });
    expect(checkLimits(input({ site: "indeed", counts: { ...counts, today_site: 9 } }))).toMatchObject({
      allowed: true,
    });
  });

  it("stops at two applications to the same company", () => {
    const r = checkLimits(input({ counts: { today_total: 2, today_site: 2, today_company: 2 } }));
    expect(r).toMatchObject({ allowed: false, code: "COMPANY_DAILY_REACHED" });
  });

  it("one captcha closes the site", () => {
    expect(checkLimits(input({ site_events_today: [ev("captcha", 0)] }))).toMatchObject({
      allowed: false,
      code: "SITE_CLOSED_CAPTCHA",
    });
  });

  it("one block closes the site", () => {
    expect(checkLimits(input({ site_events_today: [ev("block", 0)] }))).toMatchObject({
      code: "SITE_CLOSED_CAPTCHA",
    });
  });

  it("three consecutive errors close the site", () => {
    const events = [ev("error", 0), ev("error", 1), ev("error", 2)];
    expect(checkLimits(input({ site_events_today: events }))).toMatchObject({
      allowed: false,
      code: "SITE_CLOSED_ERRORS",
    });
  });

  it("error, ok, error, error does not close the site", () => {
    const events = [ev("error", 0), ev("ok", 1), ev("error", 2), ev("error", 3)];
    expect(checkLimits(input({ site_events_today: events }))).toMatchObject({ allowed: true });
  });

  it("daily total is checked before site closing", () => {
    const r = checkLimits(
      input({ counts: { today_total: 15, today_site: 0, today_company: 0 }, site_events_today: [ev("captcha", 0)] }),
    );
    expect(r).toMatchObject({ code: "DAILY_TOTAL_REACHED" });
  });

  it("wait uses the minimum delay at random 0", () => {
    const last = new Date(NOW.getTime() - 60_000);
    expect(checkLimits(input({ last_submit_at_site: last, random: () => 0 }))).toEqual({
      allowed: true,
      delay_seconds: 120,
      wait_seconds: 60,
    });
  });

  it("wait uses the maximum delay near random 1", () => {
    const last = new Date(NOW.getTime() - 60_000);
    expect(checkLimits(input({ last_submit_at_site: last, random: () => 1 }))).toEqual({
      allowed: true,
      delay_seconds: 360,
      wait_seconds: 300,
    });
  });

  it("wait is 0 once the delay has passed", () => {
    const last = new Date(NOW.getTime() - 10 * 60_000);
    expect(checkLimits(input({ last_submit_at_site: last, random: () => 1 }))).toMatchObject({ wait_seconds: 0 });
  });

  it("reset_at is the next local midnight in Istanbul", () => {
    const r = checkLimits(input({ counts: { today_total: 15, today_site: 0, today_company: 0 } }));
    expect(r).toMatchObject({ reset_at: "2026-12-14T21:00:00.000Z" });
  });

  it("reset_at near midnight rolls to the next local day", () => {
    // 23:30 Istanbul on the 14th is 20:30 UTC; the next local midnight is 21:00 UTC the same day.
    const now = new Date("2026-12-14T20:30:00Z");
    const r = checkLimits(input({ now, counts: { today_total: 15, today_site: 0, today_company: 0 } }));
    expect(r).toMatchObject({ reset_at: "2026-12-14T21:00:00.000Z" });
    // 00:30 Istanbul on the 15th is 21:30 UTC on the 14th; the reset moves a day ahead.
    const after = new Date("2026-12-14T21:30:00Z");
    const r2 = checkLimits(input({ now: after, counts: { today_total: 15, today_site: 0, today_company: 0 } }));
    expect(r2).toMatchObject({ reset_at: "2026-12-15T21:00:00.000Z" });
  });
});
