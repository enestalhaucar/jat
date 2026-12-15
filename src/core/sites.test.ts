import { describe, expect, it } from "vitest";
import { ALL_SITE_KEYS, formSite, isSearchOnly, isSiteEnabled, siteDailyLimit, siteKey } from "@/core/sites";
import { makeProfile } from "@/core/rules/testing";

describe("siteKey", () => {
  it("every key is its own name, in any spelling", () => {
    for (const key of ALL_SITE_KEYS) {
      expect(siteKey(key)).toBe(key);
      expect(siteKey(` ${key.toUpperCase().replaceAll("_", "-")} `)).toBe(key);
    }
  });

  it.each([
    ["www.kariyer.net", "kariyer_net"],
    ["smartapply.indeed.com", "indeed"],
    ["www.glassdoor.com", "glassdoor"],
    ["job-boards.eu.greenhouse.io", "greenhouse"],
    ["acme.wd5.myworkdayjobs.com", "workday"],
    ["jobs.ashbyhq.com", "ashby"],
    ["company", "company_ats"],
  ])("%s → %s", (raw, key) => expect(siteKey(raw)).toBe(key));

  it.each(["", "monster", "indeed2", "notindeed.com", "constructor", "../x", "default"])("%j is not a site", (raw) => {
    expect(siteKey(raw)).toBeNull();
  });
});

describe("site facts", () => {
  it("Glassdoor's form is Indeed's; LinkedIn is search only", () => {
    expect(formSite("glassdoor")).toBe("indeed");
    expect(formSite("lever")).toBe("lever");
    expect(ALL_SITE_KEYS.filter(isSearchOnly)).toEqual(["linkedin"]);
  });

  it("ATS sites follow the company_ats switch", () => {
    const sites = { ...makeProfile().sites, company_ats: false, indeed: true };
    expect(ALL_SITE_KEYS.filter((s) => isSiteEnabled(sites, s))).toEqual(["indeed", "glassdoor", "kariyer_net"]);
  });

  it("the limit of a key, whatever the profile calls it; the stricter one if it is there twice", () => {
    const limits = { ...makeProfile().limits, per_site_per_day: { linkedin: 8, default: 10, "kariyer-net": 3, kariyer_net: 5, greenhouse: 4 } };
    expect(siteDailyLimit(limits, "kariyer_net")).toBe(3);
    expect(siteDailyLimit(limits, "greenhouse")).toBe(4);
    expect(siteDailyLimit(limits, "lever")).toBe(10);
  });
});
