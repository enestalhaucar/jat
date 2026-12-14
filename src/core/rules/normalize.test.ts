import { describe, expect, it } from "vitest";
import { canonicalUrl, normalizeCompany, normalizeTitle } from "@/core/rules/normalize";

describe("normalizeCompany", () => {
  it('RULES §5: "X Teknoloji A.Ş." = "x teknoloji"', () => {
    expect(normalizeCompany("X Teknoloji A.Ş.")).toBe(normalizeCompany("x teknoloji"));
  });

  it.each([
    ["Acme Teknoloji A.Ş.", "acme"],
    ["ACME TEKNOLOJİ AŞ", "acme"],
    ["Acme A. Ş.", "acme"],
    ["Acme Yazılım Ltd. Şti.", "acme"],
    ["Acme Bilişim Sanayi ve Ticaret A.Ş.", "acme"],
    ["Acme San. ve Tic. Ltd. Şti.", "acme"],
    ["Acme, Inc.", "acme"],
    ["Acme LLC", "acme"],
    ["Acme GmbH", "acme"],
    ["Acme Technologies", "acme"],
    ["Acme Software B.V.", "acme"],
    ["Acme Sp. z o.o.", "acme"],
    ["Şu Anki Şirket A.Ş.", "su anki sirket"],
    ["Trendyol", "trendyol"],
    ["İnnova Bilişim Çözümleri A.Ş.", "innova bilisim cozumleri"],
  ])("%s → %s", (input, expected) => {
    expect(normalizeCompany(input)).toBe(expected);
  });

  it("never drops the first word", () => {
    expect(normalizeCompany("Yazılım Ltd. Şti.")).toBe("yazilim");
    expect(normalizeCompany("Technology Inc")).toBe("technology");
  });

  it("is case and Turkish-letter insensitive", () => {
    expect(normalizeCompany("İŞBANK")).toBe(normalizeCompany("işbank"));
    expect(normalizeCompany("IŞIK Yazılım")).toBe("isik");
  });
});

describe("normalizeTitle", () => {
  it("drops work-type and gender parentheses, keeps technology ones", () => {
    expect(normalizeTitle("Backend Developer (Hybrid)")).toBe("backend developer");
    expect(normalizeTitle("Backend Developer (m/w/d)")).toBe("backend developer");
    expect(normalizeTitle("Backend Developer (Java)")).toBe("backend developer java");
  });

  it("expands sr/jr and folds Turkish letters", () => {
    expect(normalizeTitle("Sr. Backend Developer")).toBe("senior backend developer");
    expect(normalizeTitle("Kıdemli Yazılım Geliştirici")).toBe("kidemli yazilim gelistirici");
  });
});

describe("canonicalUrl", () => {
  it.each([
    ["https://www.linkedin.com/jobs/view/123456/?refId=abc&trackingId=xyz&trk=public", "https://linkedin.com/jobs/view/123456"],
    ["https://tr.linkedin.com/jobs/view/123456", "https://linkedin.com/jobs/view/123456"],
    ["https://www.linkedin.com/jobs/search/?currentJobId=42&keywords=java&geoId=1", "https://linkedin.com/jobs/search?currentJobId=42"],
    ["https://tr.indeed.com/viewjob?jk=abc123&from=serp&tk=1", "https://tr.indeed.com/viewjob?jk=abc123"],
    ["https://boards.greenhouse.io/acme/jobs/123?gh_src=x&utm_source=li&utm_medium=job", "https://boards.greenhouse.io/acme/jobs/123"],
    ["https://jobs.lever.co/acme/abc-def/?lever-source=LinkedIn#apply", "https://jobs.lever.co/acme/abc-def"],
    ["HTTP://Careers.Example.COM/Jobs/ABC/?gclid=1&b=2&a=1", "https://careers.example.com/Jobs/ABC?a=1&b=2"],
    ["https://example.com/", "https://example.com"],
    ["https://example.com:8443/job/1", "https://example.com:8443/job/1"],
    ["  https://example.com/job?fbclid=1&UTM_CAMPAIGN=x  ", "https://example.com/job"],
  ])("%s → %s", (input, expected) => {
    expect(canonicalUrl(input)).toBe(expected);
  });

  it("returns null for non-http input", () => {
    expect(canonicalUrl("not a url")).toBeNull();
    expect(canonicalUrl("mailto:hr@example.com")).toBeNull();
    expect(canonicalUrl("javascript:alert(1)")).toBeNull();
  });

  it("gives the same key for the same job seen with different tracking", () => {
    expect(canonicalUrl("https://www.example.com/jobs/1?utm_source=a#top")).toBe(
      canonicalUrl("https://example.com/jobs/1/?refId=zzz"),
    );
  });
});
