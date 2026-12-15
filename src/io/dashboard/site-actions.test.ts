import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { recordSiteEvent } from "@/cli/commands/site";
import { type CliFixture, cliFixture, minutes, P } from "@/cli/testing";
import { runStatus } from "@/cli/commands/run";
import { limitsFor } from "@/cli/commands/limits";
import type { AgentSiteEventType } from "@/core/status-values";
import { loadOverview } from "@/io/dashboard/overview";
import { reopenSite } from "@/io/dashboard/site-actions";
import { listSiteEvents } from "@/io/db/repo";

let fx: CliFixture;
beforeEach(() => {
  fx = cliFixture();
  fx.preflight();
});
afterEach(() => fx.cleanup());

const event = (type: AgentSiteEventType, minute: number, site = "indeed") => recordSiteEvent(fx.db, P, { site, type, now: minutes(minute) });
const check = (minute: number) => limitsFor(fx.db, P, { site: "indeed", limits: fx.data().profile.limits, now: minutes(minute) });
const onOverview = (minute: number) => loadOverview(fx.db, P, { now: minutes(minute), dailyTotal: 15 }).closedSites;

describe("reopenSite (RULES §9: the owner solved the CAPTCHA)", () => {
  it("opens the site for limits check, run start and run status; a new CAPTCHA closes it again", () => {
    event("captcha", 1);
    const run = fx.start("real", { now: minutes(2) });
    expect(run.sites_closed).toEqual([
      {
        site: "indeed",
        code: "SITE_CLOSED_CAPTCHA",
        reset_at: "2026-12-15T21:00:00.000Z",
        closed_at: minutes(1).toISOString(),
        reopenable: true,
      },
    ]);
    expect(run.remaining.per_site.indeed).toBe(0);
    expect(onOverview(2)).toEqual(run.sites_closed);

    expect(reopenSite(fx.db, P, "indeed", { now: minutes(3) })).toMatchObject({ ok: true });
    expect(check(4)).toMatchObject({ allowed: true });
    expect(runStatus(fx.db, P, fx.data(), minutes(4))).toMatchObject({ sites_closed: [], remaining: { per_site: { indeed: 10 } } });
    expect(onOverview(4)).toEqual([]);

    event("captcha", 5);
    expect(check(6)).toMatchObject({ allowed: false, code: "SITE_CLOSED_CAPTCHA" });
    expect(onOverview(6)).toMatchObject([{ site: "indeed", closed_at: minutes(5).toISOString() }]);
  });

  it("refuses an open site, so a second click writes nothing", () => {
    event("captcha", 1);
    reopenSite(fx.db, P, "indeed", { now: minutes(2) });
    expect(reopenSite(fx.db, P, "indeed", { now: minutes(3) })).toEqual({ ok: false, error: "Bu site bugün kapalı değil." });
    expect(reopenSite(fx.db, P, "nowhere", { now: minutes(3) }).ok).toBe(false);
    expect(reopenSite(fx.db, "other", "indeed", { now: minutes(3) }).ok).toBe(false);
    expect(listSiteEvents(fx.db, { profile: P, since: new Date(0) }).map((e) => e.type)).toEqual(["captcha", "reopened"]);
  });

  it("refuses a site closed by a block page or by three errors", () => {
    event("block", 1);
    for (const m of [1, 2, 3]) event("error", m, "glassdoor");
    expect(onOverview(4)).toMatchObject([
      { site: "glassdoor", code: "SITE_CLOSED_ERRORS", reopenable: false },
      { site: "indeed", code: "SITE_CLOSED_CAPTCHA", reopenable: false },
    ]);
    for (const site of ["indeed", "glassdoor"]) expect(reopenSite(fx.db, P, site, { now: minutes(5) }).ok).toBe(false);
    expect(onOverview(6)).toHaveLength(2);
  });

  it("the overview lists nothing when yesterday's CAPTCHA is the only one", () => {
    event("captcha", -24 * 60);
    expect(onOverview(0)).toEqual([]);
  });
});
