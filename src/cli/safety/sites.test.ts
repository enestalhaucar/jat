import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addJob } from "@/cli/commands/job";
import { limitsFor } from "@/cli/commands/limits";
import { recordSiteEvent } from "@/cli/commands/site";
import { type CliFixture, cliFixture, minutes, P, refusalOf } from "@/cli/testing";

/** One key per site, so limits and closures cannot be split by spelling (RULES §9). */

let fx: CliFixture;
beforeEach(() => {
  fx = cliFixture();
  fx.preflight();
});
afterEach(() => fx.cleanup());

describe("one key per site", () => {
  it.each([
    ["kariyer-net", "kariyer_net"],
    ["kariyer.net", "kariyer_net"],
    ["www.kariyer.net", "kariyer_net"],
    ["Kariyer_Net", "kariyer_net"],
    ["indeed.com", "indeed"],
    ["tr.indeed.com", "indeed"],
    ["linkedin.com", "linkedin"],
    ["boards.greenhouse.io", "greenhouse"],
    ["jobs.lever.co", "lever"],
    ["company", "company_ats"],
    ["smartrecruiters", "smartrecruiters"],
  ])("%s is %s", (alias, key) => {
    recordSiteEvent(fx.db, P, { site: alias, type: "block", now: minutes(1) });
    expect(limitsFor(fx.db, P, { site: key, settings: fx.data().profile, now: minutes(2) })).toMatchObject({ code: "SITE_CLOSED_CAPTCHA" });
    expect(limitsFor(fx.db, P, { site: alias, settings: fx.data().profile, now: minutes(2) })).toMatchObject({ code: "SITE_CLOSED_CAPTCHA" });
  });

  it("job add and app applying store the key, so limits add up", async () => {
    const run = fx.start("real");
    const appId = fx.posting({ site: "kariyer-net" });
    await fx.setProfile({ path: "sites.kariyer_net", value: "true" });
    fx.ready(appId, run.run_id);
    fx.applying(appId, run.run_id, { site: "kariyer.net" });
    expect(fx.app(appId).applySite).toBe("kariyer_net");
    expect(fx.db.prepare("SELECT source_site FROM jobs").get()).toMatchObject({ source_site: "kariyer_net" });
  });

  it("an alias in the profile's limits is the same limit", () => {
    const { profile } = fx.data();
    const settings = { ...profile, limits: { ...profile.limits, per_site_per_day: { linkedin: 8, default: 10, "kariyer-net": 0 } } };
    expect(limitsFor(fx.db, P, { site: "kariyer_net", settings, now: minutes(2) })).toMatchObject({ code: "SITE_DAILY_REACHED" });
  });

  it("an unknown site is refused with the list of valid keys", () => {
    const add = () =>
      addJob(fx.db, P, fx.data(), { site: "kariyernett", url: "https://x.test/1", company: "A", title: "B" });
    expect(refusalOf(add)).toMatchObject({ code: "INVALID_SITE", details: { valid: expect.arrayContaining(["kariyer_net", "greenhouse", "company_ats"]) } });
  });
});
