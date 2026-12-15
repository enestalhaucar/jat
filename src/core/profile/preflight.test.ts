import { readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import {
  type PreflightIssue,
  type RawProfileFiles,
  REQUIRED_FIELDS,
  checkProfileFields,
  registerPreflightCheck,
  registeredPreflightChecks,
  runPreflightChecks,
  typedProfileData,
  unregisterPreflightCheck,
} from "@/core/profile/preflight";

const EXAMPLE = path.resolve("profiles/example");
const FILLED = path.resolve("src/core/profile/__fixtures__/filled");

function readRaw(dir: string): RawProfileFiles {
  const read = (file: string) => ({ status: "ok" as const, value: parse(readFileSync(path.join(dir, file), "utf8")) as unknown });
  return { profile: read("profile.yaml"), answers: read("answers.yaml"), blacklist: read("blacklist.yaml") };
}

type Obj = Record<string, unknown>;

/** Copy of the filled fixture with `edit` applied to one file's parsed YAML. */
function filledWith(file: "profile" | "answers", edit: (doc: Obj) => void): RawProfileFiles {
  const raw = readRaw(FILLED);
  const doc = structuredClone((raw[file] as { value: Obj }).value);
  edit(doc);
  return { ...raw, [file]: { status: "ok", value: doc } };
}

function setAt(doc: Obj, dotted: string, value: unknown): void {
  const keys = dotted.split(".");
  let node = doc;
  for (const key of keys.slice(0, -1)) node = node[key] as Obj;
  node[keys.at(-1)!] = value;
}

const keys = (issues: PreflightIssue[]) => issues.map((i) => `${i.code} ${i.file} ${i.path}`);

describe("checkProfileFields: profiles/example", () => {
  it("lists every template value at once (full set)", () => {
    const result = checkProfileFields(readRaw(EXAMPLE));
    expect(result.ok).toBe(false);
    expect(keys(result.problems)).toEqual([
      "PLACEHOLDER profile.yaml name",
      "PLACEHOLDER profile.yaml email",
      "PLACEHOLDER profile.yaml phone",
      "PLACEHOLDER profile.yaml current_employer",
      "ZERO_SALARY profile.yaml salary.TRY.net",
      "ZERO_SALARY profile.yaml salary.TRY.gross",
      "ZERO_SALARY profile.yaml salary.USD.net",
      "ZERO_SALARY profile.yaml salary.USD.gross",
      "ZERO_SALARY profile.yaml salary.EUR.net",
      "ZERO_SALARY profile.yaml salary.EUR.gross",
    ]);
    expect(keys(result.warnings)).toEqual(["PLACEHOLDER profile.yaml linkedin", "PLACEHOLDER profile.yaml github"]);
  });

  it("writes Turkish messages that name the field and file", () => {
    const [first] = checkProfileFields(readRaw(EXAMPLE)).problems;
    expect(first!.message_tr).toContain("Ad soyad");
    expect(first!.message_tr).toContain("şablondaki örnek değer");
    expect(first!.message_tr).toContain("profile.yaml > name");
  });
});

describe("checkProfileFields: filled fixture", () => {
  it("passes with no problems and no warnings", () => {
    const result = checkProfileFields(readRaw(FILLED));
    expect(result).toEqual({ ok: true, problems: [], warnings: [] });
  });

  it("covers exactly the RULES §2.1 table (profile + answers)", () => {
    expect(REQUIRED_FIELDS.map((r) => `${r.file} ${r.path}`)).toEqual([
      "profile.yaml name",
      "profile.yaml email",
      "profile.yaml phone",
      "profile.yaml city",
      "profile.yaml current_employer",
      "profile.yaml roles.primary",
      "profile.yaml tech.core",
      "profile.yaml experience.years",
      "profile.yaml work_authorization",
      "profile.yaml salary.TRY.net",
      "profile.yaml salary.TRY.gross",
      "profile.yaml salary.USD.net",
      "profile.yaml salary.USD.gross",
      "profile.yaml salary.EUR.net",
      "profile.yaml salary.EUR.gross",
      "answers.yaml notice_period",
      "answers.yaml military_service",
      "answers.yaml requires_visa_sponsorship",
      "answers.yaml earliest_start_date",
    ]);
  });
});

describe("each required field blanked → exactly that one MISSING problem", () => {
  const cases = REQUIRED_FIELDS.flatMap((rule) => {
    const file = rule.file === "profile.yaml" ? ("profile" as const) : ("answers" as const);
    const blanks: [string, unknown][] = [
      ["null", null],
      ["absent", undefined],
    ];
    if (["text", "email", "phone", "employer"].includes(rule.kind)) blanks.push(["empty string", "  "]);
    if (rule.kind === "list") blanks.push(["empty list", []], ["list of blanks", [""]]);
    return blanks.map(([how, value]) => [`${rule.file} ${rule.path} (${how})`, file, rule.path, value] as const);
  });

  it.each(cases)("%s", (_, file, dotted, value) => {
    const raw = filledWith(file, (doc) => {
      if (value === undefined) {
        const keys = dotted.split(".");
        const parent = keys.slice(0, -1).reduce<Obj>((n, k) => n[k] as Obj, doc);
        delete parent[keys.at(-1)!];
      } else setAt(doc, dotted, value);
    });
    const result = checkProfileFields(raw);
    expect(result.ok).toBe(false);
    expect(keys(result.problems)).toEqual([`MISSING ${file}.yaml ${dotted}`]);
    expect(result.problems[0]!.message_tr).toContain("zorunlu");
  });
});

describe("checkProfileFields: rules", () => {
  it("an empty YAML value (`name:`) is MISSING, not a type error", () => {
    const raw = readRaw(FILLED);
    const text = readFileSync(path.join(FILLED, "profile.yaml"), "utf8").replace(/^name: .*$/m, "name:");
    const result = checkProfileFields({ ...raw, profile: { status: "ok", value: parse(text) as unknown } });
    expect(keys(result.problems)).toEqual(["MISSING profile.yaml name"]);
  });

  it("current_employer none (any case) is valid", () => {
    expect(checkProfileFields(filledWith("profile", (d) => (d.current_employer = "none"))).ok).toBe(true);
    expect(checkProfileFields(filledWith("profile", (d) => (d.current_employer = " None "))).ok).toBe(true);
  });

  it("current_employer empty explains the none option", () => {
    const [p] = checkProfileFields(filledWith("profile", (d) => (d.current_employer = ""))).problems;
    expect(p!.message_tr).toContain('"none"');
  });

  it.each(["TRY", "USD", "EUR"].flatMap((c) => [`salary.${c}.net`, `salary.${c}.gross`]))("%s = 0 → ZERO_SALARY", (dotted) => {
    expect(keys(checkProfileFields(filledWith("profile", (d) => setAt(d, dotted, 0))).problems)).toEqual([
      `ZERO_SALARY profile.yaml ${dotted}`,
    ]);
  });

  it("a whole salary block left empty is six MISSING problems, no type errors", () => {
    const result = checkProfileFields(filledWith("profile", (d) => (d.salary = null)));
    expect(keys(result.problems)).toEqual(
      ["TRY", "USD", "EUR"].flatMap((c) => [`MISSING profile.yaml salary.${c}.net`, `MISSING profile.yaml salary.${c}.gross`]),
    );
  });

  it("a salary of the wrong type is INVALID", () => {
    expect(keys(checkProfileFields(filledWith("profile", (d) => setAt(d, "salary.USD.net", "çok"))).problems)).toEqual([
      "INVALID profile.yaml salary.USD.net",
    ]);
  });

  it("no site enabled → NO_SITE_ENABLED; sites left empty → MISSING", () => {
    const off = filledWith("profile", (d) => {
      for (const site of Object.keys(d.sites as Obj)) (d.sites as Obj)[site] = false;
    });
    expect(keys(checkProfileFields(off).problems)).toEqual(["NO_SITE_ENABLED profile.yaml sites"]);
    expect(keys(checkProfileFields(filledWith("profile", (d) => (d.sites = null))).problems)).toEqual(["MISSING profile.yaml sites"]);
  });

  it("review above auto_apply → THRESHOLD_ORDER; equal is fine", () => {
    const bad = filledWith("profile", (d) => (d.thresholds = { auto_apply: 60, review: 61 }));
    expect(keys(checkProfileFields(bad).problems)).toEqual(["THRESHOLD_ORDER profile.yaml thresholds"]);
    expect(checkProfileFields(filledWith("profile", (d) => (d.thresholds = { auto_apply: 60, review: 60 }))).ok).toBe(true);
  });

  it("delay min above max → DELAY_ORDER; equal is fine", () => {
    const bad = filledWith("profile", (d) => setAt(d, "limits.same_site_delay_minutes", [8, 3]));
    expect(keys(checkProfileFields(bad).problems)).toEqual(["DELAY_ORDER profile.yaml limits.same_site_delay_minutes"]);
    const linkedin = filledWith("profile", (d) => (d.linkedin_easy_apply = { delay_minutes: [12, 5] }));
    expect(keys(checkProfileFields(linkedin).problems)).toEqual(["DELAY_ORDER profile.yaml linkedin_easy_apply.delay_minutes"]);
    expect(checkProfileFields(filledWith("profile", (d) => setAt(d, "limits.same_site_delay_minutes", [4, 4]))).ok).toBe(true);
  });

  it("a malformed email or a phone without enough digits is INVALID", () => {
    expect(keys(checkProfileFields(filledWith("profile", (d) => (d.email = "deniz at mail"))).problems)).toEqual([
      "INVALID profile.yaml email",
    ]);
    expect(keys(checkProfileFields(filledWith("profile", (d) => (d.phone = "0532"))).problems)).toEqual([
      "INVALID profile.yaml phone",
    ]);
  });

  it("requires_visa_sponsorship false counts as present; a string is INVALID", () => {
    expect(checkProfileFields(filledWith("answers", (d) => (d.requires_visa_sponsorship = false))).ok).toBe(true);
    expect(checkProfileFields(filledWith("answers", (d) => (d.requires_visa_sponsorship = true))).ok).toBe(true);
    expect(keys(checkProfileFields(filledWith("answers", (d) => (d.requires_visa_sponsorship = "hayır"))).problems)).toEqual([
      "INVALID answers.yaml requires_visa_sponsorship",
    ]);
  });

  it("experience.years 0 is allowed with a warning", () => {
    const result = checkProfileFields(filledWith("profile", (d) => setAt(d, "experience.years", 0)));
    expect(result.ok).toBe(true);
    expect(keys(result.warnings)).toEqual(["ZERO_EXPERIENCE profile.yaml experience.years"]);
  });

  it("template value in an optional field is a warning, an empty optional field is nothing", () => {
    const result = checkProfileFields(filledWith("profile", (d) => (d.linkedin = "https://www.linkedin.com/in/ornek")));
    expect(result.ok).toBe(true);
    expect(keys(result.warnings)).toEqual(["PLACEHOLDER profile.yaml linkedin"]);
  });

  it("other schema problems are reported too: empty non-§2.1 field → MISSING, unknown key → INVALID", () => {
    const raw = filledWith("profile", (d) => {
      setAt(d, "location.relocation", null);
      d.nmae = "typo";
    });
    expect(keys(checkProfileFields(raw).problems)).toEqual(["MISSING profile.yaml location.relocation", "INVALID profile.yaml "]);
  });

  it("a typo next to a missing field keeps both lines (salary.USD.nett)", () => {
    const raw = filledWith("profile", (d) => setAt(d, "salary.USD", { nett: 45000, gross: 60000 }));
    expect(keys(checkProfileFields(raw).problems)).toEqual(["MISSING profile.yaml salary.USD.net", "INVALID profile.yaml salary.USD"]);
  });

  it("an empty string where a list or number is expected is one MISSING", () => {
    expect(keys(checkProfileFields(filledWith("profile", (d) => setAt(d, "tech.core", ""))).problems)).toEqual([
      "MISSING profile.yaml tech.core",
    ]);
    expect(keys(checkProfileFields(filledWith("profile", (d) => setAt(d, "salary.EUR.net", ""))).problems)).toEqual([
      "MISSING profile.yaml salary.EUR.net",
    ]);
  });

  it("missing files and YAML errors are problems; other files are still checked", () => {
    const raw: RawProfileFiles = {
      ...readRaw(EXAMPLE),
      answers: { status: "missing" },
      blacklist: { status: "yaml_error", message: "bad indentation" },
    };
    const result = checkProfileFields(raw);
    expect(keys(result.problems)).toContain("FILE_MISSING answers.yaml ");
    expect(keys(result.problems)).toContain("YAML_ERROR blacklist.yaml ");
    expect(keys(result.problems)).toContain("PLACEHOLDER profile.yaml name");
  });

  it("an empty profile.yaml lists every profile field as MISSING", () => {
    const result = checkProfileFields({ ...readRaw(FILLED), profile: { status: "ok", value: null } });
    const missing = new Set(result.problems.filter((p) => p.code === "MISSING" && p.file === "profile.yaml").map((p) => p.path));
    for (const rule of REQUIRED_FIELDS.filter((r) => r.file === "profile.yaml")) expect(missing).toContain(rule.path);
    expect(missing).toContain("sites");
    expect(result.problems.every((p) => p.code === "MISSING")).toBe(true);
  });
});

describe("typedProfileData", () => {
  it("is the parsed data for a valid profile and undefined otherwise", () => {
    expect(typedProfileData(readRaw(FILLED))?.profile.name).toBe("Deniz Kaya");
    expect(typedProfileData(filledWith("profile", (d) => (d.name = null)))).toBeUndefined();
    expect(typedProfileData({ ...readRaw(FILLED), answers: { status: "missing" } })).toBeUndefined();
  });
});

describe("registered checks (extension point)", () => {
  const now = new Date("2026-12-14T09:00:00.000Z");
  const cvProblem: PreflightIssue = { code: "CV_TOO_MANY_PAGES", file: "cv/main.tex", path: "", message_tr: "CV iki sayfa." };

  afterEach(() => {
    unregisterPreflightCheck("cv");
    unregisterPreflightCheck("mail");
  });

  it("runs every registered check after the field checks and merges problems and warnings", async () => {
    registerPreflightCheck("cv", () => ({ problems: [cvProblem] }));
    registerPreflightCheck("mail", async (ctx) => ({
      problems: [],
      warnings: [{ code: "MAIL_SLOW", file: ".env", path: "", message_tr: `yavaş: ${ctx.data?.profile.email}` }],
    }));
    const run = await runPreflightChecks(readRaw(FILLED), { profile: "filled", now });
    expect(run.ok).toBe(false);
    expect(run.checks).toEqual(["fields", "cv", "mail"]);
    expect(run.problems).toEqual([cvProblem]);
    expect(run.warnings[0]!.message_tr).toBe("yavaş: deniz.kaya.jobs@mail.test");
  });

  it("skips named checks and reports them; unknown skip names are ignored", async () => {
    registerPreflightCheck("cv", () => ({ problems: [cvProblem] }));
    const run = await runPreflightChecks(readRaw(FILLED), { profile: "filled", now, skip: ["cv", "nope"] });
    expect(run).toMatchObject({ ok: true, checks: ["fields"], skipped: ["cv"] });
  });

  it("a throwing check becomes CHECK_FAILED and field problems are still listed", async () => {
    registerPreflightCheck("mail", () => {
      throw new Error("connection refused");
    });
    const run = await runPreflightChecks(readRaw(EXAMPLE), { profile: "example", now });
    expect(run.problems.at(-1)).toMatchObject({ code: "CHECK_FAILED", message_tr: expect.stringContaining("connection refused") });
    expect(run.problems.filter((p) => p.code === "ZERO_SALARY")).toHaveLength(6);
  });

  it("passes data undefined to checks while the profile is invalid", async () => {
    let seen: unknown = "unset";
    const checks = new Map([["cv", (ctx: { data: unknown }) => ((seen = ctx.data), { problems: [] })]]);
    await runPreflightChecks(filledWith("profile", (d) => (d.name = null)), { profile: "x", now, checks });
    expect(seen).toBeUndefined();
  });

  it("rejects duplicate, reserved and malformed names", () => {
    registerPreflightCheck("cv", () => ({ problems: [] }));
    expect(() => registerPreflightCheck("cv", () => ({ problems: [] }))).toThrow(/already registered/);
    expect(() => registerPreflightCheck("fields", () => ({ problems: [] }))).toThrow(/invalid/);
    expect(() => registerPreflightCheck("Bad Name", () => ({ problems: [] }))).toThrow(/invalid/);
    expect([...registeredPreflightChecks().keys()]).toEqual(["cv"]);
  });
});
