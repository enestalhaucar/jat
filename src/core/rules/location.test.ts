import { describe, expect, it } from "vitest";
import { makeJob, makeProfile, makeRemoteJob } from "@/core/rules/testing";
import { canonicalCity, countryFromName, locationFilter, parseLocation } from "@/core/rules/location";
import { regionAccess, regionsAccess } from "@/core/rules/regions";

describe("parseLocation", () => {
  it("LinkedIn 'Istanbul, Türkiye (Hybrid)' and the company page 'İstanbul' give the same city", () => {
    const linkedin = parseLocation("Istanbul, Türkiye (Hybrid)");
    const company = parseLocation("İstanbul");
    expect(linkedin).toEqual({ city: "istanbul", country: "TR", workType: "hybrid", norm: "istanbul, tr" });
    expect(company?.city).toBe("istanbul");
    expect(company?.country).toBe("TR");
  });

  it.each([
    ["İzmir, Turkey", "izmir", "TR"],
    ["ANKARA / TÜRKİYE", "ankara", "TR"],
    ["Maslak, İstanbul, Türkiye", "istanbul", "TR"],
    ["İstanbul (Avrupa)", "istanbul", "TR"],
    ["München, Germany", "munich", "DE"],
    ["Berlin, DE", "berlin", "DE"],
    ["San Francisco, CA", "san francisco", "US"],
    ["Austin, TX", "austin", "US"],
    ["Springfield, IL, United States", "springfield", "US"],
    ["Toronto, ON, Canada", "toronto", "CA"],
    ["Amsterdam", "amsterdam", "NL"],
    ["Germany", null, "DE"],
  ])("%s → %s, %s", (raw, city, country) => {
    const loc = parseLocation(raw);
    expect(loc?.city ?? null).toBe(city);
    expect(loc?.country ?? null).toBe(country);
  });

  it("detects remote", () => {
    expect(parseLocation("Remote")).toEqual({ city: null, country: null, workType: "remote", norm: "remote" });
    expect(parseLocation("Remote - US")?.country).toBe("US");
    expect(parseLocation("Türkiye (Uzaktan)")?.workType).toBe("remote");
    expect(parseLocation("Istanbul (On-site)")?.workType).toBe("onsite");
  });

  it("returns null for empty text", () => {
    expect(parseLocation(null)).toBeNull();
    expect(parseLocation("  ")).toBeNull();
  });

  it("keeps an unknown place folded", () => {
    expect(parseLocation("Çorlu, Tekirdağ")).toMatchObject({ city: "tekirdag", country: "TR" });
    expect(parseLocation("Çorlu")).toMatchObject({ city: "corlu", country: null });
  });
});

describe("canonicalCity / countryFromName", () => {
  it("folds aliases", () => {
    expect(canonicalCity("İSTANBUL")).toBe("istanbul");
    expect(canonicalCity("Izmir")).toBe("izmir");
    expect(canonicalCity("Wien")).toBe("vienna");
    expect(countryFromName("Türkiye")).toBe("TR");
    expect(countryFromName("United Kingdom")).toBe("GB");
    expect(countryFromName("Narnia")).toBeNull();
  });
});

describe("regions", () => {
  const countryOf = countryFromName;
  it("US only + TR authorization → no", () => {
    expect(regionAccess("US", ["TR"], countryOf)).toBe("no");
  });
  it("EU membership", () => {
    expect(regionAccess("EU", ["DE"], countryOf)).toBe("yes");
    expect(regionAccess("EU", ["TR"], countryOf)).toBe("no");
  });
  it("Turkey in Europe is ambiguous, in EMEA it is a member", () => {
    expect(regionAccess("Europe", ["TR"], countryOf)).toBe("unknown");
    expect(regionAccess("EMEA", ["TR"], countryOf)).toBe("yes");
  });
  it("UK is GB; country names resolve", () => {
    expect(regionAccess("UK", ["GB"], countryOf)).toBe("yes");
    expect(regionAccess("Türkiye", ["TR"], countryOf)).toBe("yes");
  });
  it("unknown region code → unknown", () => {
    expect(regionAccess("Mars Colony", ["TR"], countryOf)).toBe("unknown");
  });
  it("combines codes: any yes wins, [] = no limit", () => {
    expect(regionsAccess(["US", "TR"], ["TR"], countryOf)).toBe("yes");
    expect(regionsAccess(["US", "Mars"], ["TR"], countryOf)).toBe("unknown");
    expect(regionsAccess(["US", "CA"], ["TR"], countryOf)).toBe("no");
    expect(regionsAccess([], ["TR"], countryOf)).toBe("yes");
    expect(regionsAccess(["worldwide"], ["TR"], countryOf)).toBe("yes");
  });
});

describe("locationFilter", () => {
  const profile = makeProfile();

  it('remote "US only" with TR authorization → REMOTE_REGION_NO_AUTH', () => {
    expect(locationFilter(makeRemoteJob({ remote_allowed_regions: ["US"] }), profile)).toMatchObject({
      result: "fail",
      code: "REMOTE_REGION_NO_AUTH",
    });
  });

  it("remote with unknown regions → REMOTE_REGION_UNKNOWN", () => {
    expect(locationFilter(makeRemoteJob({ remote_allowed_regions: null }), profile)).toMatchObject({
      result: "unknown",
      code: "REMOTE_REGION_UNKNOWN",
    });
  });

  it("remote anywhere → pass; remote limited to an authorized country → pass", () => {
    expect(locationFilter(makeRemoteJob(), profile).code).toBe("REMOTE_OK");
    expect(locationFilter(makeRemoteJob({ remote_allowed_regions: ["TR", "EU"] }), profile).code).toBe("REMOTE_OK");
    expect(locationFilter(makeRemoteJob({ remote_allowed_regions: [] }), profile).code).toBe("REMOTE_OK");
  });

  it("profile that refuses remote", () => {
    const noRemote = makeProfile({ location: { remote: "none" } });
    expect(locationFilter(makeRemoteJob(), noRemote).code).toBe("REMOTE_NOT_ACCEPTED");
  });

  it("TR onsite and hybrid are accepted when onsite_cities is empty", () => {
    expect(locationFilter(makeJob({ location: "Ankara", remote_type: "onsite" }), profile).code).toBe("ONSITE_OK");
    expect(locationFilter(makeJob({ location: "İzmir, Türkiye", remote_type: "hybrid" }), profile).code).toBe("ONSITE_OK");
  });

  it("onsite_cities limits TR cities", () => {
    const p = makeProfile({ location: { onsite_cities: ["Istanbul"] } });
    expect(locationFilter(makeJob({ location: "İstanbul, Türkiye" }), p).code).toBe("ONSITE_OK");
    expect(locationFilter(makeJob({ location: "Ankara, Türkiye" }), p)).toMatchObject({
      result: "fail",
      code: "ONSITE_CITY_NOT_ALLOWED",
    });
    expect(locationFilter(makeJob({ location: "Türkiye" }), p)).toMatchObject({ result: "unknown", code: "LOCATION_UNKNOWN" });
  });

  it("onsite abroad depends on relocation", () => {
    const job = makeJob({ location: "Berlin, Germany", remote_type: "onsite" });
    expect(locationFilter(job, profile)).toMatchObject({ result: "fail", code: "ONSITE_ABROAD" });
    expect(locationFilter(job, makeProfile({ location: { relocation: true } }))).toMatchObject({
      result: "pass",
      code: "ONSITE_RELOCATION",
    });
  });

  it("work type falls back to the location text", () => {
    expect(locationFilter(makeJob({ remote_type: null, location: "Istanbul, Türkiye (Hybrid)" }), profile).code).toBe(
      "ONSITE_OK",
    );
  });

  it("null remote_type and no work type in the location → WORK_TYPE_UNKNOWN", () => {
    expect(locationFilter(makeJob({ remote_type: null, location: "İstanbul" }), profile)).toMatchObject({
      result: "unknown",
      code: "WORK_TYPE_UNKNOWN",
    });
  });

  it("onsite with null or unplaceable location → LOCATION_UNKNOWN", () => {
    expect(locationFilter(makeJob({ location: null }), profile).code).toBe("LOCATION_UNKNOWN");
    expect(locationFilter(makeJob({ location: "Çorlu" }), profile).code).toBe("LOCATION_UNKNOWN");
  });
});
