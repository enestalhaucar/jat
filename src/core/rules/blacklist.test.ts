import { describe, expect, it } from "vitest";
import { companyFilter, hasEmployer, jobFilter, keywordFilter } from "@/core/rules/blacklist";
import { makeBlacklist, makeProfile } from "@/core/rules/testing";

describe("companyFilter", () => {
  const profile = makeProfile();

  it("blocks the current employer automatically, whatever the suffix", () => {
    expect(companyFilter("Şu Anki Şirket", profile, makeBlacklist())).toMatchObject({
      result: "fail",
      code: "CURRENT_EMPLOYER",
    });
    expect(companyFilter("SU ANKI SIRKET A.S.", profile, makeBlacklist()).code).toBe("CURRENT_EMPLOYER");
  });

  it('current_employer "none" blocks nothing', () => {
    const p = makeProfile({ current_employer: "None" });
    expect(hasEmployer(p)).toBe(false);
    expect(companyFilter("None", p, makeBlacklist()).code).toBe("COMPANY_OK");
  });

  it("blocks blacklisted companies by normalized name and group prefix", () => {
    const bl = makeBlacklist({ companies: ["X Teknoloji A.Ş.", "Garanti"] });
    expect(companyFilter("x teknoloji", profile, bl).code).toBe("COMPANY_BLACKLISTED");
    expect(companyFilter("Garanti BBVA Teknoloji", profile, bl).code).toBe("COMPANY_BLACKLISTED");
    expect(companyFilter("Garantili Yazılım", profile, bl).code).toBe("COMPANY_OK");
  });

  it("null company → COMPANY_UNKNOWN", () => {
    expect(companyFilter(null, profile, makeBlacklist())).toMatchObject({ result: "unknown", code: "COMPANY_UNKNOWN" });
  });
});

describe("jobFilter", () => {
  const bl = makeBlacklist({ jobs: [{ url: "https://www.linkedin.com/jobs/view/111/?trk=a", reason: "red" }] });

  it("blocks the rejected job by canonical URL", () => {
    expect(jobFilter(["https://tr.linkedin.com/jobs/view/111?refId=zz"], bl)).toMatchObject({
      result: "fail",
      code: "JOB_BLACKLISTED",
      detail: "red",
    });
  });

  it("blocks by apply URL too", () => {
    const byApply = makeBlacklist({ jobs: [{ url: "https://jobs.lever.co/acme/1" }] });
    expect(jobFilter(["https://linkedin.com/jobs/view/5", "https://jobs.lever.co/acme/1/?lever-source=x"], byApply).code).toBe(
      "JOB_BLACKLISTED",
    );
  });

  it("a rejection blocks only that job, not other jobs of the company", () => {
    expect(jobFilter(["https://linkedin.com/jobs/view/222"], bl).code).toBe("JOB_OK");
  });

  it("no URLs → pass", () => {
    expect(jobFilter([null, undefined], bl).code).toBe("JOB_OK");
  });
});

describe("keywordFilter", () => {
  const bl = makeBlacklist();

  it("matches keywords in the title, Turkish-aware", () => {
    expect(keywordFilter("Java STAJ Programı", null, bl)).toMatchObject({ result: "fail", code: "KEYWORD_BLACKLISTED", detail: "staj" });
  });

  it("matches keywords in the raw text", () => {
    expect(keywordFilter("Satış Temsilcisi", "Bu pozisyon KOMİSYONLU çalışmaktadır.", bl).code).toBe("KEYWORD_BLACKLISTED");
    expect(keywordFilter("Developer", "Ücretli eğitim sonrası işe başlama", bl).code).toBe("KEYWORD_BLACKLISTED");
  });

  it("does not match inside other words", () => {
    expect(keywordFilter("Backend Developer", "Join our international team building internal tools.", bl).code).toBe(
      "KEYWORD_OK",
    );
  });

  it("no title and no text → KEYWORD_UNKNOWN", () => {
    expect(keywordFilter(null, null, bl)).toMatchObject({ result: "unknown", code: "KEYWORD_UNKNOWN" });
  });
});
