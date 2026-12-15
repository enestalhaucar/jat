import { describe, expect, it } from "vitest";
import { canonicalUrl, normalizeCompany, normalizeTitle, sameJobUrl } from "@/core/rules/normalize";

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
    ["https://www.linkedin.com/jobs/search/?currentJobId=42&keywords=java&geoId=1", "https://linkedin.com/jobs/view/42"],
    ["https://tr.indeed.com/viewjob?jk=abc123&from=serp&tk=1", "https://indeed.com/viewjob?jk=abc123"],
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

/** Pairs seen on the real sites (docs/sites/*.md, 2026-12-15). */
describe("sameJobUrl", () => {
  it.each([
    ["https://tr.indeed.com/viewjob?jk=abc123&from=serp", "https://www.indeed.com/viewjob?jk=abc123"],
    ["https://tr.indeed.com/jobs?q=java&l=Ankara&vjk=abc123", "https://uk.indeed.com/viewjob?jk=abc123&tk=1"],
    ["https://www.glassdoor.com/job-listing/backend-acme-JV_IC1.htm?jl=100987&src=GD_JOB_AD", "https://www.glassdoor.co.uk/job-listing/java-acme.htm?jl=100987"],
    ["https://www.linkedin.com/jobs/view/4001/", "https://www.linkedin.com/jobs/search/?currentJobId=4001&keywords=java"],
    ["https://tr.linkedin.com/jobs/view/backend-developer-at-acme-4001?trk=x", "https://www.linkedin.com/jobs/search-results/?currentJobId=4001"],
    ["https://jobs.lever.co/acme/6f1c-aa", "https://jobs.lever.co/acme/6f1c-aa/apply?lever-source=x"],
    ["https://jobs.ashbyhq.com/acme/0a1b-22", "https://jobs.ashbyhq.com/acme/0a1b-22/application?utm_source=x"],
    ["https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/Istanbul/Dev_JR-100?q=java", "https://acme.wd5.myworkdayjobs.com/Careers/job/Istanbul/Dev_JR-100"],
    ["https://acme.wd5.myworkdayjobs.com/Careers/job/Istanbul/Dev_JR-100/apply/applyManually", "https://acme.wd5.myworkdayjobs.com/tr-TR/Careers/job/Dev_JR-100"],
    ["https://job-boards.greenhouse.io/acme/jobs/4012345", "https://boards.greenhouse.io/acme/jobs/4012345?gh_src=1"],
    ["https://job-boards.greenhouse.io/acme/jobs/4012345", "https://careers.acme.com/jobs/?gh_jid=4012345"],
    ["https://jobs.smartrecruiters.com/Acme/743999000111-backend-developer", "https://jobs.smartrecruiters.com/Acme/743999000111?trid=1"],
  ])("%s = %s", (a, b) => {
    expect(sameJobUrl(a, b)).toBe(true);
    expect(sameJobUrl(b, a)).toBe(true);
  });

  it.each([
    ["https://boards.greenhouse.io/acme/jobs/1", "https://boards.greenhouse.io/beta/jobs/1"],
    ["https://jobs.lever.co/acme/1", "https://jobs.lever.co/acme/2"],
    ["https://tr.indeed.com/viewjob?jk=a1", "https://tr.indeed.com/viewjob?jk=a2"],
    ["https://acme.wd5.myworkdayjobs.com/C/job/X/Dev_JR-1", "https://acme.wd5.myworkdayjobs.com/C/job/X/Dev_JR-2"],
    ["https://acme.com/careers/1", "https://acme.com/careers/2"],
    // Indeed's form has one address for every job, a search names none
    ["https://smartapply.indeed.com/beta/indeedapply/form/review-module", "https://smartapply.indeed.com/beta/indeedapply/form/review-module"],
    ["https://www.linkedin.com/jobs/search/?keywords=java", "https://www.linkedin.com/jobs/search/?keywords=go"],
  ])("%s ≠ %s", (a, b) => {
    expect(sameJobUrl(a, b)).toBe(false);
  });

  it("canonicalUrl gives those jobs one address", () => {
    expect(canonicalUrl("https://uk.indeed.com/jobs?q=x&vjk=a1")).toBe("https://indeed.com/viewjob?jk=a1");
    expect(canonicalUrl("https://www.glassdoor.com/job-listing/x.htm?jl=7&src=a")).toBe("https://glassdoor.com/job-listing/x.htm?jl=7");
    expect(canonicalUrl("https://job-boards.eu.greenhouse.io/Acme/jobs/7")).toBe("https://boards.eu.greenhouse.io/acme/jobs/7");
    expect(canonicalUrl("https://careers.acme.com/jobs/?gh_jid=7&utm_source=x")).toBe("https://careers.acme.com/jobs?gh_jid=7");
    expect(canonicalUrl("https://acme.wd5.myworkdayjobs.com/en-US/C/job/X/Dev_JR-1/apply?source=y")).toBe("https://acme.wd5.myworkdayjobs.com/C/job/X/Dev_JR-1");
  });
});
