import { describe, expect, it } from "vitest";
import { makeJob, makeProfile } from "@/core/rules/testing";
import { labelsFromTitle, seniorityFilter } from "@/core/rules/seniority";

const years = (min: number | null, max: number | null = null, title = "Backend Developer") =>
  makeJob({ required_years_min: min, required_years_max: max, seniority_label: null, title });
const label = (seniority_label: "intern" | "junior" | "mid" | "senior" | "lead" | "staff" | "principal") =>
  makeJob({ required_years_min: null, required_years_max: null, seniority_label, title: "Backend Developer" });
const withYears = (y: number, extra: { stretch_up?: number; stretch_down?: number } = {}) =>
  makeProfile({ experience: { years: y, ...extra } });

describe("seniorityFilter: years", () => {
  it("RULES: 1 year experience → postings up to 3 years", () => {
    expect(seniorityFilter(years(3), withYears(1)).code).toBe("SENIORITY_IN_RANGE");
    expect(seniorityFilter(years(4), withYears(1)).code).toBe("SENIORITY_ABOVE_RANGE");
  });

  it("RULES: 3 years experience → postings up to 5 years", () => {
    expect(seniorityFilter(years(5), withYears(3)).code).toBe("SENIORITY_IN_RANGE");
    expect(seniorityFilter(years(3, 5), withYears(3)).code).toBe("SENIORITY_IN_RANGE");
  });

  it("RULES: 6 years required with 3 years experience → rejected", () => {
    expect(seniorityFilter(years(6), withYears(3))).toMatchObject({ result: "fail", code: "SENIORITY_ABOVE_RANGE" });
  });

  it("stretch_down: postings far below the experience are rejected", () => {
    const senior = withYears(6);
    expect(seniorityFilter(years(0, 3), senior)).toMatchObject({ result: "fail", code: "SENIORITY_BELOW_RANGE" });
    expect(seniorityFilter(years(2, 4), senior).code).toBe("SENIORITY_IN_RANGE");
    expect(seniorityFilter(years(0, 3), withYears(6, { stretch_down: 3 })).code).toBe("SENIORITY_IN_RANGE");
    expect(seniorityFilter(years(1), senior).code).toBe("SENIORITY_IN_RANGE");
  });

  it("stretch_up is configurable", () => {
    expect(seniorityFilter(years(5), withYears(3, { stretch_up: 1 })).code).toBe("SENIORITY_ABOVE_RANGE");
  });

  it("years win over the label; a reversed range is swapped", () => {
    const job = makeJob({ required_years_min: 2, required_years_max: 3, seniority_label: "senior" });
    expect(seniorityFilter(job, withYears(1)).code).toBe("SENIORITY_IN_RANGE");
    expect(seniorityFilter(years(5, 2), withYears(3)).code).toBe("SENIORITY_IN_RANGE");
  });

  it("only a maximum given", () => {
    expect(seniorityFilter(years(null, 2), withYears(1)).code).toBe("SENIORITY_IN_RANGE");
  });
});

describe("seniorityFilter: label and title (no years in the posting)", () => {
  it("Senior ≈ 5+: accepted at 3 years, rejected at 2", () => {
    expect(seniorityFilter(label("senior"), withYears(3)).code).toBe("SENIORITY_IN_RANGE");
    expect(seniorityFilter(label("senior"), withYears(2)).code).toBe("SENIORITY_ABOVE_RANGE");
  });

  it("Lead/Staff/Principal ≈ 8+", () => {
    expect(seniorityFilter(label("lead"), withYears(3)).code).toBe("SENIORITY_ABOVE_RANGE");
    expect(seniorityFilter(label("staff"), withYears(6)).code).toBe("SENIORITY_IN_RANGE");
    expect(seniorityFilter(label("principal"), withYears(5)).code).toBe("SENIORITY_ABOVE_RANGE");
  });

  it("Junior ≈ 0-2 and Mid ≈ 2-5 with stretch_down", () => {
    expect(seniorityFilter(label("junior"), withYears(3)).code).toBe("SENIORITY_IN_RANGE");
    expect(seniorityFilter(label("junior"), withYears(5)).code).toBe("SENIORITY_BELOW_RANGE");
    expect(seniorityFilter(label("mid"), withYears(8)).code).toBe("SENIORITY_BELOW_RANGE");
  });

  it("infers the label from the title when the agent gave none", () => {
    expect(seniorityFilter(years(null, null, "Senior Backend Engineer"), withYears(2)).code).toBe("SENIORITY_ABOVE_RANGE");
    expect(seniorityFilter(years(null, null, "Kıdemli Yazılım Geliştirici"), withYears(3)).code).toBe("SENIORITY_IN_RANGE");
    expect(seniorityFilter(years(null, null, "Lead Backend Engineer"), withYears(3)).code).toBe("SENIORITY_ABOVE_RANGE");
    expect(seniorityFilter(years(null, null, "Mid/Senior Backend Developer"), withYears(1)).code).toBe("SENIORITY_IN_RANGE");
  });

  it("internships are always rejected (label or title)", () => {
    expect(seniorityFilter(label("intern"), withYears(0))).toMatchObject({ result: "fail", code: "INTERN" });
    expect(seniorityFilter(years(0, 1, "Backend Intern"), withYears(0)).code).toBe("INTERN");
    expect(seniorityFilter(makeJob({ title: "Yaz Stajyeri", seniority_label: "junior" }), withYears(0)).code).toBe("INTERN");
    expect(seniorityFilter(makeJob({ title: "Stajyer Yazılımcı", seniority_label: "junior" }), withYears(0)).code).toBe("INTERN");
  });

  it("nothing known → SENIORITY_UNKNOWN", () => {
    expect(seniorityFilter(years(null, null, "Backend Developer"), withYears(3))).toMatchObject({
      result: "unknown",
      code: "SENIORITY_UNKNOWN",
    });
    expect(seniorityFilter(years(null, null, ""), withYears(3)).code).toBe("SENIORITY_UNKNOWN");
  });
});

describe("labelsFromTitle", () => {
  it("does not read 'International' as intern", () => {
    expect(labelsFromTitle("International Backend Engineer")).toEqual([]);
    expect(labelsFromTitle("Sr. Java Developer")).toEqual(["senior"]);
  });
});
