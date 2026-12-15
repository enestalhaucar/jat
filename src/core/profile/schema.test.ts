import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { Answers, Blacklist, Profile, formatIssues } from "@/core/profile/schema";

const example = (file: string) => parse(readFileSync(path.resolve("profiles/example", file), "utf8")) as Record<string, unknown>;

function clone<T>(v: T): T {
  return structuredClone(v);
}

describe("Profile schema", () => {
  it("parses profiles/example/profile.yaml field for field", () => {
    const p = Profile.parse(example("profile.yaml"));
    expect(p.salary).toEqual({ TRY: { net: 0, gross: 0 }, USD: { net: 0, gross: 0 }, EUR: { net: 0, gross: 0 } });
    expect(p.experience).toEqual({ years: 3, stretch_up: 2, stretch_down: 2 });
    expect(p.location).toEqual({
      remote: "anywhere",
      onsite_countries: ["TR"],
      onsite_cities: [],
      relocation: false,
      timezone_max_offset: 4,
    });
    expect(p.languages).toEqual({ cv: "en", apply_in: ["tr", "en"] });
    expect(p.limits).toEqual({
      daily_total: 15,
      per_site_per_day: { linkedin: 8, default: 10 },
      per_company_per_day: 2,
      same_site_delay_minutes: [2, 6],
    });
    expect(p.sites.linkedin).toBe(false);
    expect(p.thresholds).toEqual({ auto_apply: 70, review: 55 });
  });

  it("accepts current_employer: none and template values (placeholders are the preflight's job)", () => {
    const raw = clone(example("profile.yaml"));
    raw.current_employer = "none";
    expect(Profile.safeParse(raw).success).toBe(true);
  });

  it("email_aliases: optional, addresses only", () => {
    const raw = clone(example("profile.yaml"));
    delete raw.email_aliases;
    expect(Profile.parse(raw).email_aliases).toEqual([]);
    raw.email_aliases = ["other@example.test", "not an address"];
    expect(formatIssues(Profile.safeParse(raw).error!)).toEqual([{ path: "email_aliases.1", message: "Expected an e-mail address" }]);
  });

  it("cv: a profile from before the key gets the defaults; half of it is enough; other values are refused", () => {
    const raw = clone(example("profile.yaml"));
    expect(Profile.parse(raw).cv).toEqual({ mode: "as_is", max_pages: 2 });
    delete raw.cv;
    expect(Profile.parse(raw).cv).toEqual({ mode: "as_is", max_pages: 2 });
    raw.cv = { mode: "tailored" };
    expect(Profile.parse(raw).cv).toEqual({ mode: "tailored", max_pages: 2 });
    for (const cv of [{ mode: "other" }, { max_pages: 0 }, { max_pages: 4 }, { max_pages: 1.5 }]) {
      expect(Profile.safeParse({ ...raw, cv }).success, JSON.stringify(cv)).toBe(false);
    }
  });

  it("linkedin_easy_apply: off for a profile from before the key, next to its LinkedIn address", () => {
    const raw = clone(example("profile.yaml"));
    expect(Profile.parse(raw).linkedin_easy_apply).toEqual({ enabled: false, delay_minutes: [5, 12] });
    delete raw.linkedin_easy_apply;
    expect(Profile.parse(raw)).toMatchObject({
      linkedin: "https://www.linkedin.com/in/ornek",
      linkedin_easy_apply: { enabled: false, delay_minutes: [5, 12] },
    });
    raw.linkedin_easy_apply = { enabled: true };
    expect(Profile.parse(raw).linkedin_easy_apply).toEqual({ enabled: true, delay_minutes: [5, 12] });
    for (const value of [{ enabled: "yes" }, { delay_minutes: [5] }, { easy_apply: true }]) {
      expect(Profile.safeParse({ ...raw, linkedin_easy_apply: value }).success, JSON.stringify(value)).toBe(false);
    }
  });

  it("gives a path-precise error for a wrong type", () => {
    const raw = clone(example("profile.yaml")) as { salary: { USD: { net: unknown } } };
    raw.salary.USD.net = "çok";
    const r = Profile.safeParse(raw);
    expect(r.success).toBe(false);
    expect(formatIssues(r.error!)).toEqual([{ path: "salary.USD.net", message: "Expected number, received string" }]);
  });

  it("reports a missing field as Required and an unknown key by name", () => {
    const raw = clone(example("profile.yaml")) as { salary: { EUR: Record<string, unknown> } };
    delete raw.salary.EUR.gross;
    raw.salary.EUR.nett = 1;
    const issues = formatIssues(Profile.safeParse(raw).error!);
    expect(issues).toContainEqual({ path: "salary.EUR.gross", message: "Required" });
    expect(issues.find((i) => i.path === "salary.EUR")?.message).toMatch(/nett/);
  });

  it("rejects a lower-case country code and an unknown apply language", () => {
    const raw = clone(example("profile.yaml")) as { work_authorization: unknown; languages: { apply_in: unknown } };
    raw.work_authorization = ["tr"];
    raw.languages.apply_in = ["de"];
    const paths = formatIssues(Profile.safeParse(raw).error!).map((i) => i.path);
    expect(paths).toEqual(expect.arrayContaining(["work_authorization.0", "languages.apply_in.0"]));
  });

  it("fills defaults for optional lists and stretch values", () => {
    const raw = clone(example("profile.yaml")) as Record<string, Record<string, unknown>>;
    delete raw.roles!.secondary;
    delete raw.experience!.stretch_up;
    delete raw.location!.onsite_cities;
    delete raw.linkedin;
    const p = Profile.parse(raw);
    expect(p.roles.secondary).toEqual([]);
    expect(p.experience.stretch_up).toBe(2);
    expect(p.location.onsite_cities).toEqual([]);
    expect(p.linkedin).toBeUndefined();
  });

  it("requires same_site_delay_minutes to be a [min, max] pair", () => {
    const raw = clone(example("profile.yaml")) as { limits: { same_site_delay_minutes: unknown } };
    raw.limits.same_site_delay_minutes = [2];
    expect(formatIssues(Profile.safeParse(raw).error!)[0]!.path).toMatch(/^limits\.same_site_delay_minutes/);
  });
});

describe("Answers schema", () => {
  it("parses the example including demographics and an empty custom list", () => {
    const a = Answers.parse(example("answers.yaml"));
    expect(a.requires_visa_sponsorship).toBe(false);
    expect(a.demographics?.gender).toBe("Belirtmek istemiyorum");
    expect(a.custom).toEqual([]);
  });

  it("accepts custom {question, answer} entries and extra scalar answers", () => {
    const raw = { ...example("answers.yaml"), custom: [{ question: "Q?", answer: "A" }], github_username: "ornek" };
    expect(Answers.parse(raw).custom).toEqual([{ question: "Q?", answer: "A" }]);
  });

  it("rejects a custom entry without an answer", () => {
    const raw = { ...example("answers.yaml"), custom: [{ question: "Q?" }] };
    expect(formatIssues(Answers.safeParse(raw).error!)).toContainEqual({ path: "custom.0.answer", message: "Required" });
  });
});

describe("Blacklist schema", () => {
  it("parses the example", () => {
    expect(Blacklist.parse(example("blacklist.yaml"))).toEqual({
      companies: [],
      jobs: [],
      keywords: ["staj", "intern", "komisyonlu", "ücretli eğitim"],
    });
  });

  it("requires job entries to be {url, reason}", () => {
    expect(Blacklist.safeParse({ jobs: [{ url: "https://x.test/1", reason: "red" }] }).success).toBe(true);
    expect(formatIssues(Blacklist.safeParse({ jobs: ["https://x.test/1"] }).error!)[0]!.path).toBe("jobs.0");
  });
});
