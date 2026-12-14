import { describe, expect, it } from "vitest";
import { ExtractedJob, parseExtractedJob } from "@/core/job/extracted";

describe("ExtractedJob", () => {
  it("accepts an empty object and fills every field with null", () => {
    const job = ExtractedJob.parse({});
    expect(Object.keys(job)).toHaveLength(18);
    expect(Object.values(job).every((v) => v === null)).toBe(true);
  });

  it("accepts a fully extracted posting", () => {
    const result = parseExtractedJob({
      title: "Senior Backend Engineer",
      company: "Acme",
      location: "Remote",
      remote_type: "remote",
      remote_allowed_regions: ["EU", "TR"],
      required_timezone: { tz: "CET", overlap_hours: 4 },
      required_years_min: 5,
      required_years_max: null,
      seniority_label: "senior",
      languages_required: ["English"],
      posting_language: "en",
      tech_stack: ["Java"],
      role_family: "backend",
      salary_info: { currency: "EUR", min: 60000, max: 80000, period: "year", extra: "kept" },
      apply_url: "https://jobs.lever.co/acme/1",
      ats: "lever",
      closed: false,
      suspicious_signals: [],
    });
    expect(result.ok).toBe(true);
  });

  it('accepts "none" as required_timezone', () => {
    expect(ExtractedJob.parse({ required_timezone: "none" }).required_timezone).toBe("none");
  });

  it("rejects a timezone object without tz or offset", () => {
    const result = parseExtractedJob({ required_timezone: { overlap_hours: 4 } });
    expect(result.ok).toBe(false);
  });

  it("rejects unknown keys and wrong enums with the field path", () => {
    const result = parseExtractedJob({ remote_regions: ["EU"], seniority_label: "guru" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const paths = result.issues.map((i) => i.path);
    expect(paths).toContain("seniority_label");
    expect(paths).toContain("");
  });

  it("rejects negative years", () => {
    expect(parseExtractedJob({ required_years_min: -1 }).ok).toBe(false);
  });
});
