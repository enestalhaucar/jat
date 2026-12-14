import { describe, expect, it } from "vitest";
import { ExtractedJob, type ExtractedJobInput } from "@/core/job/extracted";
import { FILTER_NAMES, REASON_CODE_LABELS, REASON_CODES } from "@/core/rules/codes";
import { decide, type DecideInput, runFilters } from "@/core/rules/decide";
import { dedupeKey } from "@/core/rules/dedupe";
import { makeBlacklist, makeJob, makeProfile, makeRemoteJob } from "@/core/rules/testing";
import { normalizeCompany } from "@/core/rules/normalize";

const NOW = new Date("2026-01-15T12:00:00Z");

function run(job: ExtractedJobInput | ReturnType<typeof makeJob>, extra: Partial<DecideInput> = {}) {
  return decide({
    job: ExtractedJob.parse(job),
    profile: makeProfile(),
    blacklist: makeBlacklist(),
    listing: { url: "https://www.linkedin.com/jobs/view/1001/", rawText: "We build backend services in Java." },
    score: 80,
    now: NOW,
    ...extra,
  });
}

describe("decide: baseline", () => {
  it("the fixture job passes every filter and is auto-applied at score 80", () => {
    const v = run(makeJob());
    expect(v.filters.every((f) => f.result === "pass")).toBe(true);
    expect(v).toMatchObject({ outcome: "auto", decision: "auto", codes: ["SCORE_AUTO"], score: 80 });
  });

  it("runs every filter once, in a fixed order", () => {
    expect(runFilters({ job: makeJob(), profile: makeProfile(), blacklist: makeBlacklist(), score: 80, now: NOW }).map((f) => f.filter)).toEqual([
      ...FILTER_NAMES,
    ]);
  });
});

describe("P6 Kabul — kıdem", () => {
  it("1 year experience accepts a 3-year posting", () => {
    expect(run(makeJob({ required_years_min: 3, required_years_max: null }), { profile: makeProfile({ experience: { years: 1 } }) }).outcome).toBe("auto");
  });
  it("3 years experience accepts a 5-year posting", () => {
    expect(run(makeJob({ required_years_min: 5, required_years_max: null })).outcome).toBe("auto");
  });
  it("6 years required with 3 years experience → skip", () => {
    expect(run(makeJob({ required_years_min: 6, required_years_max: null }))).toMatchObject({
      outcome: "skip",
      codes: ["SENIORITY_ABOVE_RANGE"],
    });
  });
  it("stretch_down: a junior posting for 6 years experience → skip", () => {
    const v = run(makeJob({ required_years_min: 0, required_years_max: 2 }), { profile: makeProfile({ experience: { years: 6 } }) });
    expect(v).toMatchObject({ outcome: "skip", codes: ["SENIORITY_BELOW_RANGE"] });
  });
  it("from the title: Senior ≈ 5+ (accepted at 3 years)", () => {
    const v = run(makeJob({ title: "Senior Backend Developer", seniority_label: null, required_years_min: null, required_years_max: null }));
    expect(v.outcome).toBe("auto");
  });
  it("from the title: Lead ≈ 8+ (rejected at 3 years)", () => {
    const v = run(makeJob({ title: "Lead Backend Developer", seniority_label: null, required_years_min: null, required_years_max: null }));
    expect(v).toMatchObject({ outcome: "skip", codes: ["SENIORITY_ABOVE_RANGE"] });
  });
  it("internship → skip", () => {
    expect(run(makeJob({ seniority_label: "intern" }))).toMatchObject({ outcome: "skip", codes: ["INTERN"] });
  });
});

describe("P6 Kabul — lokasyon", () => {
  it('"US only" remote with TR work authorization → skip', () => {
    expect(run(makeRemoteJob({ remote_allowed_regions: ["US"] }))).toMatchObject({
      outcome: "skip",
      codes: ["REMOTE_REGION_NO_AUTH"],
    });
  });
  it("remote region unknown → queue", () => {
    expect(run(makeRemoteJob({ remote_allowed_regions: null }))).toMatchObject({
      outcome: "queue",
      codes: ["REMOTE_REGION_UNKNOWN"],
    });
  });
  it("PST working hours mandatory and timezone_max_offset exceeded → skip", () => {
    expect(run(makeRemoteJob({ required_timezone: { tz: "PST" } }))).toMatchObject({
      outcome: "skip",
      codes: ["TIMEZONE_TOO_FAR"],
    });
  });
  it("TR onsite → accepted", () => {
    expect(run(makeJob({ location: "Ankara, Türkiye", remote_type: "onsite" })).outcome).toBe("auto");
  });
  it("onsite abroad → skip without relocation", () => {
    expect(run(makeJob({ location: "Berlin, Germany" }))).toMatchObject({ outcome: "skip", codes: ["ONSITE_ABROAD"] });
  });
  it("onsite abroad → accepted with relocation", () => {
    expect(run(makeJob({ location: "Berlin, Germany" }), { profile: makeProfile({ location: { relocation: true } }) }).outcome).toBe("auto");
  });
});

describe("P6 Kabul — dil", () => {
  it("German required → skip", () => {
    expect(run(makeJob({ languages_required: ["German"] }))).toMatchObject({
      outcome: "skip",
      codes: ["LANGUAGE_REQUIRED_OTHER"],
    });
  });
  it("tr removed from apply_in → a Turkish posting is skipped", () => {
    const enOnly = makeProfile({ languages: { apply_in: ["en"] } });
    expect(run(makeJob({ posting_language: "tr" }), { profile: enOnly })).toMatchObject({
      outcome: "skip",
      codes: ["LANGUAGE_NOT_ALLOWED"],
    });
    expect(run(makeJob({ posting_language: "tr" })).outcome).toBe("auto");
  });
});

describe("P6 Kabul — tekrar ve kara liste", () => {
  it('normalize: "X Teknoloji A.Ş." = "x teknoloji"', () => {
    expect(normalizeCompany("X Teknoloji A.Ş.")).toBe(normalizeCompany("x teknoloji"));
    const bl = makeBlacklist({ companies: ["x teknoloji"] });
    expect(run(makeJob({ company: "X Teknoloji A.Ş." }), { blacklist: bl })).toMatchObject({
      outcome: "skip",
      codes: ["COMPANY_BLACKLISTED"],
    });
  });
  it('LinkedIn "Istanbul, Türkiye (Hybrid)" and the company page "İstanbul" have the same key', () => {
    expect(dedupeKey({ company: "Acme A.Ş.", title: "Backend Developer", location: "Istanbul, Türkiye (Hybrid)", remoteType: "hybrid" })).toBe(
      dedupeKey({ company: "Acme", title: "Backend Developer", location: "İstanbul" }),
    );
  });
  it("current_employer is blocked", () => {
    expect(run(makeJob({ company: "Şu Anki Şirket" }))).toMatchObject({ outcome: "skip", codes: ["CURRENT_EMPLOYER"] });
  });
  it("a rejection blocks only that job", () => {
    const bl = makeBlacklist({ jobs: [{ url: "https://linkedin.com/jobs/view/1001", reason: "red" }] });
    expect(run(makeJob(), { blacklist: bl })).toMatchObject({ outcome: "skip", codes: ["JOB_BLACKLISTED"] });
    const other = run(makeJob({ apply_url: null }), { blacklist: bl, listing: { url: "https://linkedin.com/jobs/view/2002", rawText: "x" } });
    expect(other.outcome).toBe("auto");
  });
  it("keyword blacklist", () => {
    const v = run(makeJob(), { listing: { url: "https://acme.com/j/1", rawText: "Pozisyon komisyonlu çalışmaktadır." } });
    expect(v).toMatchObject({ outcome: "skip", codes: ["KEYWORD_BLACKLISTED"] });
  });
  it("role.excluded", () => {
    expect(run(makeJob({ title: "Teknik Destek Uzmanı", role_family: null }))).toMatchObject({
      outcome: "skip",
      codes: ["ROLE_EXCLUDED"],
    });
  });
  it("zero tech overlap → skip", () => {
    expect(run(makeJob({ tech_stack: ["Swift", "iOS"] }))).toMatchObject({ outcome: "skip", codes: ["TECH_NO_OVERLAP"] });
  });
});

describe("P6 Kabul — eşikler", () => {
  it.each([
    [100, "auto", "SCORE_AUTO"],
    [70, "auto", "SCORE_AUTO"],
    [69, "queue", "SCORE_REVIEW"],
    [55, "queue", "SCORE_REVIEW"],
    [54, "skip", "SCORE_BELOW_REVIEW"],
    [0, "skip", "SCORE_BELOW_REVIEW"],
  ] as const)("score %d → %s", (score, outcome, code) => {
    expect(run(makeJob(), { score })).toMatchObject({ outcome, codes: [code] });
  });
  it("custom thresholds from the profile", () => {
    const p = makeProfile({ thresholds: { auto_apply: 90, review: 40 } });
    expect(run(makeJob(), { score: 80, profile: p }).outcome).toBe("queue");
    expect(run(makeJob(), { score: 45, profile: p }).outcome).toBe("queue");
  });
  it("missing or invalid score → queue", () => {
    expect(run(makeJob(), { score: null })).toMatchObject({ outcome: "queue", codes: ["SCORE_MISSING"] });
    expect(run(makeJob(), { score: 101 })).toMatchObject({ outcome: "queue", codes: ["SCORE_INVALID"] });
    expect(run(makeJob(), { score: Number.NaN })).toMatchObject({ outcome: "queue", codes: ["SCORE_INVALID"] });
  });
  it("a high score never overrides a failing filter", () => {
    expect(run(makeJob({ tech_stack: ["Swift"] }), { score: 100 }).outcome).toBe("skip");
  });
});

describe("P6 Kabul — her karar neden kodu taşır", () => {
  const cases: ExtractedJobInput[] = [
    makeJob(),
    makeJob({ tech_stack: ["Swift"] }),
    makeJob({ tech_stack: null }),
    makeJob({ suspicious_signals: ["fee"] }),
    {},
  ];
  it.each(cases.map((c, i) => [i, c] as const))("case %d has codes from the known list", (_i, job) => {
    const v = run(job);
    expect(v.codes.length).toBeGreaterThan(0);
    for (const code of v.codes) expect(REASON_CODES).toContain(code);
    for (const f of v.filters) expect(REASON_CODES).toContain(f.code);
  });
  it("every reason code has a Turkish label", () => {
    for (const code of REASON_CODES) expect(REASON_CODE_LABELS[code]).toBeTruthy();
  });
});

describe("decide: all failing codes, unknowns and special outcomes", () => {
  it("skip lists every failing code", () => {
    const v = run(makeJob({ tech_stack: ["Swift"], languages_required: ["German"], closed: true }));
    expect(v.outcome).toBe("skip");
    expect(v.codes).toEqual(["CLOSED", "TECH_NO_OVERLAP", "LANGUAGE_REQUIRED_OTHER"]);
  });
  it("a failing filter wins over unknown ones", () => {
    const v = run(makeJob({ tech_stack: ["Swift"], posting_language: null }));
    expect(v).toMatchObject({ outcome: "skip", codes: ["TECH_NO_OVERLAP"] });
  });
  it("closed → skip CLOSED", () => {
    expect(run(makeJob({ closed: true }))).toMatchObject({ outcome: "skip", decision: "skip", codes: ["CLOSED"] });
  });
  it("suspicious signals → suspicious outcome, stored as skip", () => {
    const v = run(makeJob({ suspicious_signals: ["asks for an application fee"], tech_stack: ["Swift"] }));
    expect(v).toMatchObject({ outcome: "suspicious", decision: "skip", codes: ["SUSPICIOUS"] });
  });
  it("the listing fills title/company/location the extraction left null", () => {
    const v = run(makeJob({ title: null, company: null, location: null }), {
      listing: { url: "https://acme.com/1", title: "Backend Developer", company: "Şu Anki Şirket A.Ş.", location: "İstanbul", rawText: "x" },
    });
    expect(v).toMatchObject({ outcome: "skip", codes: ["CURRENT_EMPLOYER"] });
  });
  it("a fully null extraction is queued with every unknown code, never auto", () => {
    const v = run({}, { listing: {}, score: 100 });
    expect(v.outcome).toBe("queue");
    expect(v.codes).toEqual([
      "SUSPICIOUS_UNKNOWN",
      "CLOSED_UNKNOWN",
      "COMPANY_UNKNOWN",
      "KEYWORD_UNKNOWN",
      "ROLE_UNKNOWN",
      "TECH_UNKNOWN",
      "SENIORITY_UNKNOWN",
      "WORK_TYPE_UNKNOWN",
      "TIMEZONE_UNKNOWN",
      "LANGUAGE_UNKNOWN",
      "LANGUAGE_REQUIREMENT_UNKNOWN",
    ]);
  });
});

describe("decide: a null field → unknown → queue, for each filter", () => {
  const cases: [string, ExtractedJobInput, Partial<DecideInput>, string][] = [
    ["suspicious_signals", { suspicious_signals: null }, {}, "SUSPICIOUS_UNKNOWN"],
    ["closed", { closed: null }, {}, "CLOSED_UNKNOWN"],
    ["company", { company: null }, {}, "COMPANY_UNKNOWN"],
    ["title and raw text (keyword)", { title: null }, { listing: { url: "https://acme.com/1" } }, "KEYWORD_UNKNOWN"],
    ["title and role_family (role)", { title: null, role_family: null }, {}, "ROLE_UNKNOWN"],
    ["tech_stack", { tech_stack: null }, {}, "TECH_UNKNOWN"],
    ["years, label and title hint (seniority)", { required_years_min: null, required_years_max: null, seniority_label: null }, {}, "SENIORITY_UNKNOWN"],
    ["remote_type (location)", { remote_type: null }, {}, "WORK_TYPE_UNKNOWN"],
    ["location of an onsite job", { location: null }, {}, "LOCATION_UNKNOWN"],
    ["remote_allowed_regions of a remote job", { location: "Remote", remote_type: "remote", remote_allowed_regions: null }, {}, "REMOTE_REGION_UNKNOWN"],
    ["required_timezone of a remote job", { location: "Remote", remote_type: "remote", remote_allowed_regions: ["GLOBAL"], required_timezone: null }, {}, "TIMEZONE_UNKNOWN"],
    ["posting_language", { posting_language: null }, {}, "LANGUAGE_UNKNOWN"],
    ["languages_required", { languages_required: null }, {}, "LANGUAGE_REQUIREMENT_UNKNOWN"],
  ];

  it.each(cases)("%s", (_name, override, extra, code) => {
    const job = makeJob(override);
    const v = run(job, { score: 100, ...extra });
    expect(v.outcome).toBe("queue");
    expect(v.codes).toContain(code);
  });

  it("the role filter queues an unmatched title (ROLE_UNMATCHED)", () => {
    expect(run(makeJob({ title: "Ruby Developer", role_family: null }))).toMatchObject({
      outcome: "queue",
      codes: ["ROLE_UNMATCHED"],
    });
  });

  it('"Senior Java Developer" without role_family is auto-applied; "iOS Developer" with an iOS stack is skipped', () => {
    expect(run(makeJob({ title: "Senior Java Developer", role_family: null, seniority_label: null })).outcome).toBe("auto");
    expect(run(makeJob({ title: "iOS Developer", role_family: null, tech_stack: ["Swift", "iOS"] }))).toMatchObject({
      outcome: "skip",
      codes: ["TECH_NO_OVERLAP"],
    });
  });
});
