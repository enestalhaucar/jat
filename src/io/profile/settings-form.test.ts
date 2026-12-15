import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PREFLIGHT_MAX_AGE_MS, requirePreflight } from "@/cli/commands/run";
import { PREFLIGHT_KV_KEY, type PreflightReport } from "@/core/profile/preflight";
import { kvGet, kvSet } from "@/io/db/repo";
import { openTempDb, type TempDb } from "@/io/db/repo/test-db";
import { loadProfileOrThrow } from "@/io/profile/load";
import {
  INITIAL_INPUT,
  changeBlacklist,
  parseList,
  parseMoneyField,
  parseNumberField,
  parseSettingsForm,
  type RefreshedReport,
  saveSettings,
  toFormValues,
} from "@/io/profile/settings-form";
import { updateProfileFile } from "@/io/profile/save";
import { useTempProfiles, type TempProfiles } from "@/io/profile/testing";

let tp: TempProfiles;
let tdb: TempDb;
beforeEach(() => {
  tp = useTempProfiles();
  tdb = openTempDb();
});
afterEach(() => {
  tdb.cleanup();
  tp.cleanup();
});

const read = (file: string) => readFileSync(path.join(tp.dir(), file), "utf8");

/** The form as the page would render it for the current files, with overrides applied. */
function formFor(overrides: Record<string, string | string[] | null> = {}): FormData {
  const d = loadProfileOrThrow("example");
  const values = toFormValues(d.profile, d.answers);
  const fd = new FormData();
  for (const [name, list] of Object.entries(values)) {
    if (name in overrides) continue;
    for (const v of list) fd.append(name, v);
  }
  for (const [name, v] of Object.entries(overrides)) {
    if (v === null) continue;
    for (const item of Array.isArray(v) ? v : [v]) fd.append(name, item);
  }
  return fd;
}

/** Every field the template leaves open: the field checks pass with these. */
const COMPLETE = {
  name: "Ayşe Yılmaz",
  phone: "+90 532 111 22 33",
  current_employer: "none",
  "salary.TRY.net": "80000",
  "salary.TRY.gross": "100000",
  "salary.USD.net": "40000",
  "salary.USD.gross": "50000",
  "salary.EUR.net": "38000",
  "salary.EUR.gross": "48000",
  "answers.notice_period": "1 ay",
  linkedin: "",
  github: "",
};

/** The mailbox card writes the address, not this form. */
const setEmail = () => updateProfileFile("example", "profile", (doc) => doc.set("email", "ayse.jobs@gmail.com"));

describe("parsers", () => {
  it("splits lists on commas and lines, trims and dedupes", () => {
    expect(parseList("Backend Developer, backend developer\n  Go ,\n\n")).toEqual(["Backend Developer", "Go"]);
    expect(parseList("")).toEqual([]);
  });

  it.each([
    ["1500", 1500],
    ["1,5", 1.5],
    [" 0 ", 0],
  ])("number %j", (raw, value) => {
    expect(parseNumberField(raw, {})).toEqual({ value });
  });

  it.each(["", "abc", "-5", "1e3", "12 000"])("rejects number %j", (raw) => {
    expect(parseNumberField(raw, {})).toHaveProperty("error");
  });

  it.each([
    ["4 saat", 4],
    ["2+", 2],
    ["3 yıl", 3],
  ])("number with a unit %j", (raw, value) => {
    expect(parseNumberField(raw, {})).toEqual({ value });
  });

  it.each([
    ["150000", 150000],
    ["150.000", 150000],
    ["150,000", 150000],
    ["150 000 TL", 150000],
    ["₺1.250.000,50", 1250000],
    ["$75,000", 75000],
  ])("salary %j", (raw, value) => {
    expect(parseMoneyField(raw)).toEqual({ value });
  });

  it.each(["", "abc", "-5", "150k", "1.5", "15.00", "100-120"])("rejects salary %j instead of guessing", (raw) => {
    expect(parseMoneyField(raw)).toHaveProperty("error");
  });

  it("enforces int and max", () => {
    expect(parseNumberField("2.5", { int: true })).toHaveProperty("error");
    expect(parseNumberField("101", { int: true, max: 100 })).toHaveProperty("error");
  });
});

describe("parseSettingsForm", () => {
  it("round-trips the current files without errors", () => {
    const parsed = parseSettingsForm(formFor());
    expect(parsed.errors).toEqual({});
    const get = (p: string) => parsed.profile.find((u) => u.path === p)?.value;
    expect(get("roles.primary")).toEqual(["Backend Developer", "Backend Engineer"]);
    expect(get("sites.linkedin")).toBe(false);
    expect(get("sites.indeed")).toBe(true);
    expect(get("languages.apply_in")).toEqual(["tr", "en"]);
    expect(get("limits.same_site_delay_minutes.0")).toBe(2);
    expect(parsed.answers.find((u) => u.path === "willing_to_relocate")?.value).toBe(false);
  });

  it("handles checkboxes, lists, upper-case countries and empty optionals", () => {
    const parsed = parseSettingsForm(
      formFor({
        "sites.linkedin": "on",
        "sites.indeed": null,
        "languages.apply_in": ["en"],
        "work_authorization": "tr, de",
        linkedin: "  ",
        "roles.secondary": "",
      }),
    );
    expect(parsed.errors).toEqual({});
    const get = (p: string) => parsed.profile.find((u) => u.path === p)?.value;
    expect(get("sites.linkedin")).toBe(true);
    expect(get("sites.indeed")).toBe(false);
    expect(get("languages.apply_in")).toEqual(["en"]);
    expect(get("work_authorization")).toEqual(["TR", "DE"]);
    expect(get("linkedin")).toBe("");
    expect(get("roles.secondary")).toEqual([]);
  });

  it("aliases: lower case, no duplicates, only addresses", () => {
    const aliases = (value: string) => parseSettingsForm(formFor({ email_aliases: value }));
    expect(aliases("Ayse@Example.com, ayse@example.com\nother@x.test").profile.find((u) => u.path === "email_aliases")?.value).toEqual([
      "ayse@example.com",
      "other@x.test",
    ]);
    expect(aliases("ayse at example").errors).toEqual({ email_aliases: expect.stringContaining("e-posta adresi değil") });
  });

  it("the application address is not part of the form, so a stale page cannot overwrite it", () => {
    expect(parseSettingsForm(formFor({ email: "stale@x.test" })).profile.map((u) => u.path)).not.toContain("email");
  });

  it("reports per-field errors", () => {
    const parsed = parseSettingsForm(
      formFor({ "salary.USD.net": "-1", "salary.EUR.gross": "abc", "work_authorization": "Turkey", "thresholds.auto_apply": "150" }),
    );
    expect(Object.keys(parsed.errors).sort()).toEqual(["salary.EUR.gross", "salary.USD.net", "thresholds.auto_apply", "work_authorization"]);
  });
});

describe("saveSettings", () => {
  it("writes salary and answers, keeps comments and unrelated lines", async () => {
    const before = read("profile.yaml");
    const state = await saveSettings(
      "example",
      formFor({ "salary.TRY.net": "85000", "salary.USD.gross": "60000", "answers.notice_period": "2 hafta" }),
      { db: tdb.db },
    );
    expect(state.status).toBe("saved");
    const after = read("profile.yaml");
    expect(after).not.toBe(before);
    expect(after).toContain("# ZORUNLU: başvuru e-postası, kişisel adresin olabilir (RULES §12)");
    expect(after).toContain("# aylık");
    expect(after).toMatch(/TRY: \{ net: 85000, gross: 0 \}/);
    const d = loadProfileOrThrow("example");
    expect(d.profile.salary.USD.gross).toBe(60000);
    expect(d.answers.notice_period).toBe("2 hafta");
    expect(read("answers.yaml")).toContain("# Form cevap bankası.");
    expect(read("answers.yaml")).toContain('notice_period: "2 hafta"');
  });

  it("does not rewrite files when nothing changed", async () => {
    const state = await saveSettings("example", formFor(), { db: tdb.db });
    expect(state.status).toBe("saved");
    expect(read("profile.yaml")).toBe(readFileSync(path.resolve("profiles/example/profile.yaml"), "utf8"));
    expect(read("answers.yaml")).toBe(readFileSync(path.resolve("profiles/example/answers.yaml"), "utf8"));
  });

  it("a profile from before email_aliases is not touched until one is added", async () => {
    const file = path.join(tp.dir(), "profile.yaml");
    writeFileSync(file, read("profile.yaml").replace(/^email_aliases:.*\n/m, ""));
    const before = read("profile.yaml");
    await saveSettings("example", formFor(), { db: tdb.db });
    expect(read("profile.yaml")).toBe(before);
    expect(loadProfileOrThrow("example").profile.email_aliases).toEqual([]);
    expect((await saveSettings("example", formFor({ email_aliases: "other@x.test" }), { db: tdb.db })).status).toBe("saved");
    expect(loadProfileOrThrow("example").profile.email_aliases).toEqual(["other@x.test"]);
  });

  it("LinkedIn Easy Apply: off by default, switched on and off again, also in a profile from before it", async () => {
    const file = path.join(tp.dir(), "profile.yaml");
    const old = read("profile.yaml").replace(/^linkedin_easy_apply:.*\n(?: {2}.*\n)+\n/m, "");
    expect(old).not.toContain("easy_apply");
    writeFileSync(file, old);
    const stored = () => loadProfileOrThrow("example").profile.linkedin_easy_apply;
    const save = async (over: Parameters<typeof formFor>[0] = {}) =>
      expect((await saveSettings("example", formFor(over), { db: tdb.db })).status).toBe("saved");

    await save();
    expect(read("profile.yaml")).toBe(old);
    expect(stored()).toEqual({ enabled: false, delay_minutes: [5, 12] });
    await save({ "linkedin_easy_apply.delay_minutes.1": "20" });
    expect(stored()).toEqual({ enabled: false, delay_minutes: [5, 20] });
    await save({ "linkedin_easy_apply.enabled": "on" });
    expect(stored()).toEqual({ enabled: true, delay_minutes: [5, 20] });
    await save(); // the page as it is now: still on
    expect(stored().enabled).toBe(true);
    await save({ "linkedin_easy_apply.enabled": null });
    expect(stored()).toEqual({ enabled: false, delay_minutes: [5, 20] });
    expect(loadProfileOrThrow("example").profile.linkedin).toBe("https://www.linkedin.com/in/ornek");
  });

  it("saves booleans, lists and sites", async () => {
    await saveSettings(
      "example",
      formFor({
        "sites.linkedin": "on",
        "roles.primary": "Platform Engineer, SRE",
        "location.relocation": "on",
        "answers.requires_visa_sponsorship": "on",
        "languages.apply_in": ["en"],
      }),
      { db: tdb.db },
    );
    const d = loadProfileOrThrow("example");
    expect(d.profile.sites.linkedin).toBe(true);
    expect(d.profile.roles.primary).toEqual(["Platform Engineer", "SRE"]);
    expect(d.profile.location.relocation).toBe(true);
    expect(d.profile.languages.apply_in).toEqual(["en"]);
    expect(d.answers.requires_visa_sponsorship).toBe(true);
  });

  it.each([
    ["negative", "-100"],
    ["not a number", "çok"],
  ])("invalid salary (%s) → named, not written; the other fields are saved", async (_label, bad) => {
    const before = loadProfileOrThrow("example").profile.salary.TRY.net;
    const state = await saveSettings("example", formFor({ "salary.TRY.net": bad, "answers.notice_period": "3 ay" }), { db: tdb.db });
    expect(state.status).toBe("partial");
    expect(state.failed).toEqual([{ name: "salary.TRY.net", label: "TRY net (aylık)", message: expect.any(String) }]);
    expect(state.values?.["salary.TRY.net"]).toEqual([bad]);
    const d = loadProfileOrThrow("example");
    expect(d.profile.salary.TRY.net).toBe(before);
    expect(d.answers.notice_period).toBe("3 ay");
  });

  it("a blank number keeps the stored value and blocks nothing", async () => {
    const state = await saveSettings("example", formFor({ "location.timezone_max_offset": "", city: "Ankara" }), { db: tdb.db });
    expect(state.status).toBe("saved");
    expect(state.values?.["location.timezone_max_offset"]).toEqual(["4"]);
    const d = loadProfileOrThrow("example");
    expect(d.profile.location.timezone_max_offset).toBe(4);
    expect(d.profile.city).toBe("Ankara");
  });

  it("an old page does not blank what /jat-setup wrote meanwhile", async () => {
    const opened = formFor({ "tech.core": "" });
    opened.set(INITIAL_INPUT, JSON.stringify({ "tech.core": [""], city: ["İstanbul"] }));
    opened.set("city", "İzmir");
    await updateProfileFile("example", "profile", (doc) => doc.setIn(["tech", "core"], ["Swift"]));
    await saveSettings("example", opened, { db: tdb.db });
    const d = loadProfileOrThrow("example");
    expect(d.profile.tech.core).toEqual(["Swift"]);
    expect(d.profile.city).toBe("İzmir");
  });

  it("clearing a list on purpose still clears it", async () => {
    const fd = formFor({ "tech.familiar": "" });
    fd.set(INITIAL_INPUT, JSON.stringify({ "tech.familiar": ["Docker"] }));
    await saveSettings("example", fd, { db: tdb.db });
    expect(loadProfileOrThrow("example").profile.tech.familiar).toEqual([]);
  });

  it("recomputes field checks and updates the kv report, keeping other checks", async () => {
    const now = new Date("2026-12-14T10:00:00.000Z");
    const prev: PreflightReport = {
      ok: false,
      profile: "example",
      problems: [
        { code: "PLACEHOLDER", file: "profile.yaml", path: "name", message_tr: "eski alan sorunu" },
        { code: "CV_TOO_MANY_PAGES", file: "cv/main.tex", path: "", message_tr: "CV bir sayfa değil" },
      ],
      warnings: [],
      checked_at: "2026-12-13T10:00:00.000Z",
      checks: ["fields", "cv", "mail"],
      skipped: [],
    };
    kvSet(tdb.db, "example", PREFLIGHT_KV_KEY, prev);

    // example template: salaries are 0 → ZERO_SALARY problems; set them all so field checks pass except placeholders
    await saveSettings("example", formFor({ "salary.TRY.net": "80000" }), { db: tdb.db, now });
    const report = kvGet<RefreshedReport>(tdb.db, "example", PREFLIGHT_KV_KEY)!.value;
    expect(report.checked_at).toBe(prev.checked_at);
    expect(report.fields_checked_at).toBe(now.toISOString());
    expect(report.fields_refreshed).toBe(true);
    expect(report.checks).toEqual(["fields", "cv", "mail"]);
    expect(report.problems.some((p) => p.message_tr === "eski alan sorunu")).toBe(false);
    expect(report.problems.some((p) => p.path === "salary.TRY.net")).toBe(false);
    expect(report.problems.some((p) => p.path === "salary.TRY.gross")).toBe(true);
    expect(report.problems.some((p) => p.code === "CV_TOO_MANY_PAGES")).toBe(true);
    expect(report.ok).toBe(false);
  });

  it("does not cache a green result when no report existed (cv/mail never ran)", async () => {
    await setEmail();
    const fd = formFor(COMPLETE);
    const state = await saveSettings("example", fd, { db: tdb.db });
    expect(state.status).toBe("saved");
    expect(kvGet(tdb.db, "example", PREFLIGHT_KV_KEY)).toBeUndefined();
  });
});

describe("a settings save and the age of the preflight", () => {
  const CHECKED = new Date("2026-12-10T10:00:00.000Z");
  const green: PreflightReport = {
    ok: true,
    profile: "example",
    problems: [],
    warnings: [],
    checked_at: CHECKED.toISOString(),
    checks: ["fields", "cv", "mail"],
    skipped: [],
  };

  beforeEach(async () => {
    await setEmail();
  });

  it("does not make an old CV and mailbox check fresh: run start still refuses", async () => {
    kvSet(tdb.db, "example", PREFLIGHT_KV_KEY, green, CHECKED);
    const now = new Date(CHECKED.getTime() + PREFLIGHT_MAX_AGE_MS + 60_000);
    expect((await saveSettings("example", formFor(COMPLETE), { db: tdb.db, now })).status).toBe("saved");
    expect(kvGet<PreflightReport>(tdb.db, "example", PREFLIGHT_KV_KEY)!.value.ok).toBe(true);
    expect(() => requirePreflight(tdb.db, "example", now)).toThrow(expect.objectContaining({ details: expect.objectContaining({ state: "stale" }) }));
  });

  it("keeps a check of the last 24 hours usable", async () => {
    kvSet(tdb.db, "example", PREFLIGHT_KV_KEY, green, CHECKED);
    const now = new Date(CHECKED.getTime() + 60_000);
    await saveSettings("example", formFor(COMPLETE), { db: tdb.db, now });
    expect(() => requirePreflight(tdb.db, "example", now)).not.toThrow();
  });

  it("red then fixed from the form, without any real preflight: still no preflight", async () => {
    const now = new Date(CHECKED.getTime());
    await saveSettings("example", formFor({ "salary.TRY.net": "80000" }), { db: tdb.db, now });
    expect(kvGet<PreflightReport>(tdb.db, "example", PREFLIGHT_KV_KEY)!.value.ok).toBe(false);
    await saveSettings("example", formFor(COMPLETE), { db: tdb.db, now });
    expect(() => requirePreflight(tdb.db, "example", now)).toThrow(expect.objectContaining({ details: expect.objectContaining({ state: "missing" }) }));
  });
});

describe("changeBlacklist", () => {
  it("adds with dedupe (case and diacritics folded) and removes", async () => {
    expect(await changeBlacklist("example", "add", "company", "Acme A.Ş.")).toEqual({ ok: true, status: "added" });
    expect(await changeBlacklist("example", "add", "company", "  ACME a.ş. ")).toEqual({ ok: true, status: "exists" });
    expect(await changeBlacklist("example", "add", "keyword", "Sigorta")).toEqual({ ok: true, status: "added" });
    expect(await changeBlacklist("example", "add", "keyword", "sıgorta")).toEqual({ ok: true, status: "exists" });
    expect(loadProfileOrThrow("example").blacklist.companies).toEqual(["Acme A.Ş."]);
    expect(await changeBlacklist("example", "remove", "company", "acme a.ş.")).toEqual({ ok: true, status: "removed" });
    expect(await changeBlacklist("example", "remove", "company", "acme a.ş.")).toEqual({ ok: true, status: "absent" });
    expect(read("blacklist.yaml")).toContain("# Bu şirketlerin hiçbir ilanına başvurulmaz");
  });

  it("stores jobs as {url, reason}, default reason, exact url dedupe", async () => {
    expect(await changeBlacklist("example", "add", "job", "https://x.test/jobs/1", "red geldi")).toEqual({ ok: true, status: "added" });
    expect(await changeBlacklist("example", "add", "job", "https://x.test/jobs/2")).toEqual({ ok: true, status: "added" });
    expect(await changeBlacklist("example", "add", "job", "https://x.test/jobs/1", "başka")).toEqual({ ok: true, status: "exists" });
    expect(loadProfileOrThrow("example").blacklist.jobs).toEqual([
      { url: "https://x.test/jobs/1", reason: "red geldi" },
      { url: "https://x.test/jobs/2", reason: "manual" },
    ]);
    expect(await changeBlacklist("example", "remove", "job", "https://x.test/jobs/1")).toEqual({ ok: true, status: "removed" });
    expect(loadProfileOrThrow("example").blacklist.jobs).toHaveLength(1);
  });

  it("rejects empty values and non-http job urls without writing", async () => {
    const before = read("blacklist.yaml");
    expect(await changeBlacklist("example", "add", "company", "   ")).toMatchObject({ ok: false });
    expect(await changeBlacklist("example", "add", "job", "javascript:alert(1)")).toMatchObject({ ok: false });
    expect(await changeBlacklist("example", "add", "job", "not a url")).toMatchObject({ ok: false });
    expect(read("blacklist.yaml")).toBe(before);
  });
});
