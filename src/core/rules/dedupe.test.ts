import { describe, expect, it } from "vitest";
import { dedupeKey, jobKeys, placeKey } from "@/core/rules/dedupe";

describe("dedupeKey", () => {
  it("LinkedIn 'Istanbul, Türkiye (Hybrid)' and the company page 'İstanbul' share a key", () => {
    const linkedin = dedupeKey({
      company: "Acme Teknoloji A.Ş.",
      title: "Backend Developer (Hybrid)",
      location: "Istanbul, Türkiye (Hybrid)",
      remoteType: "hybrid",
    });
    const companyPage = dedupeKey({ company: "Acme", title: "Backend Developer", location: "İstanbul" });
    expect(linkedin).toBe(companyPage);
    expect(linkedin).toBe("acme|backend developer|istanbul");
  });

  it("remote jobs use 'remote' instead of a city", () => {
    expect(dedupeKey({ company: "Acme", title: "Backend Developer", location: "Istanbul", remoteType: "remote" })).toBe(
      "acme|backend developer|remote",
    );
    expect(placeKey("Remote - EU", null)).toBe("remote");
  });

  it("different cities or titles are different jobs", () => {
    const a = dedupeKey({ company: "Acme", title: "Backend Developer", location: "İstanbul" });
    expect(dedupeKey({ company: "Acme", title: "Backend Developer", location: "Ankara" })).not.toBe(a);
    expect(dedupeKey({ company: "Acme", title: "Backend Developer (Go)", location: "İstanbul" })).not.toBe(a);
  });

  it("unknown location gives an empty place", () => {
    expect(placeKey(null, null)).toBe("");
    expect(placeKey("Germany", "onsite")).toBe("de");
  });
});

describe("jobKeys", () => {
  it("produces every normalized jobs column", () => {
    const result = jobKeys({
      company: "Acme Teknoloji A.Ş.",
      title: "Sr. Backend Developer",
      location: "Istanbul, Türkiye (Hybrid)",
      remoteType: "hybrid",
      url: "https://www.linkedin.com/jobs/view/123/?trk=x",
      applyUrl: "https://boards.greenhouse.io/acme/jobs/9?gh_src=li",
    });
    expect(result).toEqual({
      ok: true,
      keys: {
        companyNorm: "acme",
        titleNorm: "senior backend developer",
        locationNorm: "istanbul, tr",
        dedupeKey: "acme|senior backend developer|istanbul",
        canonicalUrl: "https://linkedin.com/jobs/view/123",
        applyUrl: "https://boards.greenhouse.io/acme/jobs/9",
      },
    });
  });

  it("rejects a listing URL that is not http(s)", () => {
    expect(jobKeys({ company: "Acme", title: "Dev", url: "nope" })).toEqual({ ok: false, reason: "INVALID_URL" });
  });

  it("null location and apply URL", () => {
    const result = jobKeys({ company: "Acme", title: "Dev", url: "https://acme.com/jobs/1" });
    expect(result.ok && result.keys.locationNorm).toBeNull();
    expect(result.ok && result.keys.applyUrl).toBeNull();
  });
});
