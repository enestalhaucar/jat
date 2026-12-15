import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { markApplying, ownerCvFor, prepareApp, type PreparedAnswer, showApp } from "@/cli/commands/app";
import { limitsFor } from "@/cli/commands/limits";
import { recordSiteEvent } from "@/cli/commands/site";
import { type CliFixture, cliFixture, minutes, P } from "@/cli/testing";
import { makePdf } from "@/io/cv/testing";
import { loadCvView } from "@/io/cv/view";
import { confirmLinkedinCv, linkedinCvDownload, loadLinkedinCvView } from "@/io/dashboard/linkedin-cv";
import { reopenSite } from "@/io/dashboard/site-actions";

/** LinkedIn "Easy Apply" (RULES §4): only after the owner's switch, with the CV they put there, slowly. */

const code = (c: string, details?: Record<string, unknown>) => expect.objectContaining(details ? { code: c, details: expect.objectContaining(details) } : { code: c });
const SLOW = 120_000;
const RESUME = "Ayse-Kaya-CV.pdf";
const LINES = Array.from({ length: 12 }, (_, i) => `Built service number ${i} with Java and Docker`);
const FIRST = makePdf([LINES]);
const SECOND = makePdf([[...LINES, "Speaks Turkish and English"]]);

let fx: CliFixture;
beforeEach(async () => {
  fx = cliFixture();
  await set("cv.mode", "as_is");
  await set("name", "Ayşe Kaya");
  await set("sites.linkedin", "true");
  rmSync(path.join(fx.profilesDir, P, "cv", "main.tex"));
  upload(FIRST);
  fx.preflight();
});
afterEach(() => fx.cleanup());

const set = (at: string, value: string) => fx.setProfile({ path: at, value });
const upload = (pdf: Buffer) => writeFileSync(path.join(fx.profilesDir, P, "cv", "source.pdf"), pdf);
const switchOn = () => set("linkedin_easy_apply.enabled", "true");
const card = async () => loadLinkedinCvView(fx.db, P, await loadCvView(fx.db, P));
/** The owner presses "LinkedIn'e yükledim" on the page as it is now. */
const confirm = async () => expect(confirmLinkedinCv(fx.db, P, (await card())!.cv!, minutes(0))).toMatchObject({ tone: "ok" });
const easyApplyJob = (over: Parameters<CliFixture["posting"]>[0] = {}) => fx.posting({ site: "linkedin", applyUrl: null, ...over });
const check = (now = minutes(5), random = 0) => limitsFor(fx.db, P, { site: "linkedin", settings: fx.data().profile, now, random: () => random });

async function prepare(appId: number, runId: number): Promise<PreparedAnswer> {
  const r = prepareApp(fx.db, P, fx.data(), { appId, runId, now: minutes(1), cv: await ownerCvFor(fx.db, P, fx.data(), { build: true }) });
  if (r.skipped) throw new Error(JSON.stringify(r));
  return r;
}
const applying = async (appId: number, runId: number, over: { now?: Date; site?: string; resume?: string | null } = {}) =>
  markApplying(fx.db, P, fx.data(), {
    appId,
    runId,
    site: over.site ?? "linkedin",
    now: over.now ?? minutes(5),
    cv: await ownerCvFor(fx.db, P, fx.data(), { build: false }),
    resume: over.resume === null ? undefined : (over.resume ?? RESUME),
  });
const submitted = (appId: number, p: PreparedAnswer, now = minutes(6)) => fx.submitted(appId, p, { now });

describe("who may apply on LinkedIn", () => {
  it("off by default: search only, and the reason says so", async () => {
    const run = fx.start("real");
    const appId = easyApplyJob();
    expect(await prepare(appId, run.run_id)).toMatchObject({ easy_apply: { allowed: false, code: "SITE_SEARCH_ONLY", reason: "EASY_APPLY_OFF" } });
    await expect(applying(appId, run.run_id)).rejects.toEqual(code("SITE_SEARCH_ONLY", { reason: "EASY_APPLY_OFF" }));
    expect(check()).toEqual({ allowed: false, code: "SITE_SEARCH_ONLY", reason: "EASY_APPLY_OFF" });
    expect(fx.app(appId).status).toBe("scored");
    expect(await card()).toBeNull();
  });

  it("on, but the CV is tailored: refused with that reason", async () => {
    await switchOn();
    await confirm();
    const run = fx.start("real");
    const appId = easyApplyJob();
    await prepare(appId, run.run_id);
    await set("cv.mode", "tailored");
    await expect(applying(appId, run.run_id)).rejects.toEqual(code("SITE_SEARCH_ONLY", { reason: "CV_NOT_AS_IS" }));
    expect(check()).toEqual({ allowed: false, code: "SITE_SEARCH_ONLY", reason: "CV_NOT_AS_IS" });
    expect(await card()).toMatchObject({ state: "tailored", cv: null });
    expect(linkedinCvDownload(fx.db, P)).toBeNull();
  });

  it("the site switched off wins over Easy Apply", async () => {
    await switchOn();
    await confirm();
    const run = fx.start("real");
    const appId = easyApplyJob();
    await prepare(appId, run.run_id);
    await set("sites.linkedin", "false");
    await expect(applying(appId, run.run_id)).rejects.toEqual(code("SITE_DISABLED"));
  });

  it("on, with the confirmed CV: prepared, sent and recorded with what was selected", async () => {
    await switchOn();
    await confirm();
    const run = fx.start("real");
    expect(run.remaining.per_site.linkedin).toBe(8);
    const appId = easyApplyJob();
    const p = await prepare(appId, run.run_id);
    expect(p.easy_apply).toEqual({ allowed: true, resume: RESUME });
    expect(path.basename(p.cv_pdf_target)).toBe(RESUME);
    expect(check()).toMatchObject({ allowed: true, wait_seconds: 0 });
    expect(await applying(appId, run.run_id)).toMatchObject({ status: "applying", apply_site: "linkedin" });
    expect(submitted(appId, p)).toMatchObject({ status: "applied", stored: ["evidence", "answers"] });
    expect(showApp(fx.db, P, appId)).toMatchObject({
      apply_site: "linkedin",
      cv_pdf: p.cv_pdf_target,
      notes: [expect.objectContaining({ by: "agent", text: expect.stringContaining(`LinkedIn'de seçilen kayıtlı CV: ${RESUME}`) })],
    });
  });

  it("another entry, or not saying which one, is refused", async () => {
    await switchOn();
    await confirm();
    const run = fx.start("real");
    const appId = easyApplyJob();
    await prepare(appId, run.run_id);
    for (const resume of ["CV-2023.pdf", "ayse-kaya-cv.pdf", `${RESUME} (1)`, null]) {
      await expect(applying(appId, run.run_id, { resume })).rejects.toEqual(code("LINKEDIN_RESUME_MISMATCH", { resume: RESUME }));
    }
    expect(fx.app(appId)).toMatchObject({ status: "scored", notes: [] });
  });

  it("through the CLI, switched on with profile set", () => {
    const on = fx.jat("profile", "set", P, "--path", "linkedin_easy_apply.enabled", "--value", "true");
    expect(on).toMatchObject({ status: 0, json: { changed: true, value: true } });
    expect(fx.data().profile.linkedin_easy_apply).toEqual({ enabled: true, delay_minutes: [5, 12] });
    expect(fx.jat("limits", "check", P, "--site", "linkedin")).toMatchObject({
      status: 0,
      json: { allowed: false, code: "LINKEDIN_CV_UNCONFIRMED", reason: "CV_NEVER_CONFIRMED", today_total: 0 },
    });
    expect(fx.jat("wait", P, "--site", "linkedin")).toMatchObject({ status: 0, json: { waited_seconds: 0, code: "LINKEDIN_CV_UNCONFIRMED" } });
    confirmLinkedinCv(fx.db, P, { name: RESUME, hash: loadHash() });
    fx.preflight({ checked_at: new Date().toISOString() });
    const appId = String(easyApplyJob({ now: new Date() }));
    const runId = String(fx.jat("run", "start", P, "--mode", "real").json.run_id);
    expect(fx.jat("app", "prepare", P, "--app", appId, "--run", runId)).toMatchObject({ status: 0, json: { easy_apply: { allowed: true, resume: RESUME } } });
    const args = ["app", "applying", P, "--app", appId, "--run", runId, "--site", "linkedin"];
    expect(fx.jat(...args)).toMatchObject({ status: 2, json: { code: "LINKEDIN_RESUME_MISMATCH", resume: RESUME } });
    expect(fx.jat(...args, "--resume", RESUME)).toMatchObject({ status: 0, json: { status: "applying", apply_site: "linkedin" } });
  }, SLOW);
  const loadHash = () => loadLinkedinCvView(fx.db, P, { mode: "as_is", state: "ready" })!.cv!.hash;
});

describe("the CV on LinkedIn", () => {
  it("not confirmed yet: refused everywhere, the row stays in the work list", async () => {
    await switchOn();
    const run = fx.start("real");
    expect(run.remaining.per_site.linkedin).toBe(0);
    const appId = easyApplyJob();
    expect((await prepare(appId, run.run_id)).easy_apply).toEqual({ allowed: false, code: "LINKEDIN_CV_UNCONFIRMED", reason: "CV_NEVER_CONFIRMED" });
    await expect(applying(appId, run.run_id)).rejects.toEqual(code("LINKEDIN_CV_UNCONFIRMED", { reason: "CV_NEVER_CONFIRMED" }));
    expect(fx.app(appId).status).toBe("scored");
  });

  it("changed after the confirmation: refused until the owner confirms the new one", async () => {
    await switchOn();
    await confirm();
    expect(await card()).toMatchObject({ state: "confirmed", cv: { name: RESUME } });
    upload(SECOND);
    expect(await card()).toMatchObject({ state: "changed" });
    expect(check()).toEqual({ allowed: false, code: "LINKEDIN_CV_UNCONFIRMED", reason: "CV_CHANGED" });
    const run = fx.start("real");
    const appId = easyApplyJob();
    await prepare(appId, run.run_id);
    await expect(applying(appId, run.run_id)).rejects.toEqual(code("LINKEDIN_CV_UNCONFIRMED", { reason: "CV_CHANGED" }));
    await confirm();
    expect(await applying(appId, run.run_id)).toMatchObject({ status: "applying" });
  });

  it("a new name is a new file name there, so it is asked again", async () => {
    await switchOn();
    await confirm();
    await set("name", "Ayşe Yılmaz");
    expect(await card()).toMatchObject({ state: "changed", cv: { name: "Ayse-Yilmaz-CV.pdf" } });
    expect(check()).toMatchObject({ code: "LINKEDIN_CV_UNCONFIRMED", reason: "CV_CHANGED" });
  });

  it("the download is the sent file under its sending name; an outdated page confirms nothing", async () => {
    await switchOn();
    const shown = (await card())!.cv!;
    const file = linkedinCvDownload(fx.db, P)!;
    expect(file.name).toBe(RESUME);
    expect(readFileSync(file.path).equals(FIRST)).toBe(true);
    upload(SECOND);
    expect(confirmLinkedinCv(fx.db, P, shown)).toMatchObject({ tone: "error" });
    expect(await card()).toMatchObject({ state: "never" });
  });

  it("a CV that cannot be sent is not offered", async () => {
    await switchOn();
    upload(makePdf([["scan"]]));
    expect(await card()).toMatchObject({ state: "no_cv", cv: null });
  });

  it("only the dashboard confirms: no command module names the function or the stored key", () => {
    const dir = path.resolve("src/cli");
    const sources = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
    expect(sources.filter((f) => /confirmLinkedinCv|LINKEDIN_CV_KV_KEY|dashboard\/linkedin-cv/.test(readFileSync(path.join(dir, f), "utf8")))).toEqual([]);
  });
});

describe("slower than other sites, and stopped by a warning", () => {
  beforeEach(async () => {
    await switchOn();
    await confirm();
  });

  it("the pause comes from linkedin_easy_apply.delay_minutes; other sites keep theirs", async () => {
    const run = fx.start("real");
    const [a, b, c] = [easyApplyJob(), easyApplyJob(), fx.posting()];
    for (const id of [a, b, c]) await prepare(id, run.run_id);
    await applying(a, run.run_id, { now: minutes(5) });
    expect(check(minutes(6), 0)).toMatchObject({ allowed: true, delay_seconds: 5 * 60, wait_seconds: 4 * 60 });
    expect(check(minutes(6), 1)).toMatchObject({ allowed: true, delay_seconds: 12 * 60, wait_seconds: 11 * 60 });
    await expect(applying(b, run.run_id, { now: minutes(9) })).rejects.toEqual(code("PACING", { wait_seconds: 60 }));
    expect(await applying(c, run.run_id, { now: minutes(9), site: "greenhouse" })).toMatchObject({ status: "applying" });
    expect(await applying(b, run.run_id, { now: minutes(10) })).toMatchObject({ status: "applying" });
  });

  it("the daily LinkedIn limit", async () => {
    await set("limits.per_site_per_day.linkedin", "1");
    const run = fx.start("real");
    const [a, b] = [easyApplyJob(), easyApplyJob()];
    for (const id of [a, b]) await prepare(id, run.run_id);
    await applying(a, run.run_id);
    expect(check(minutes(60))).toMatchObject({ allowed: false, code: "SITE_DAILY_REACHED" });
    await expect(applying(b, run.run_id, { now: minutes(60) })).rejects.toEqual(code("SITE_DAILY_REACHED"));
  });

  it("a block closes LinkedIn for the day and nobody can reopen it, not even after a CAPTCHA was solved", async () => {
    const run = fx.start("real");
    const appId = easyApplyJob();
    await prepare(appId, run.run_id);
    recordSiteEvent(fx.db, P, { site: "linkedin", type: "captcha", now: minutes(1) });
    expect(check(minutes(2))).toMatchObject({ allowed: false, code: "SITE_CLOSED_CAPTCHA" });
    expect(reopenSite(fx.db, P, "linkedin", { now: minutes(2) })).toMatchObject({ ok: true });
    recordSiteEvent(fx.db, P, { site: "linkedin", type: "block", detail: "unusual activity", now: minutes(3) });
    expect(reopenSite(fx.db, P, "linkedin", { now: minutes(4) })).toMatchObject({ ok: false });
    await expect(applying(appId, run.run_id)).rejects.toEqual(code("SITE_CLOSED_CAPTCHA"));
    expect(check(minutes(60 * 11))).toMatchObject({ allowed: false, code: "SITE_CLOSED_CAPTCHA" });
    expect(check(minutes(60 * 24))).toMatchObject({ allowed: true });
  });

  it("the same job already sent on the company's site is not sent again", async () => {
    const run = fx.start("real");
    const company = fx.posting({ company: "Acme", applyUrl: "https://jobs.lever.co/acme/77" });
    const linkedin = easyApplyJob({ company: "Acme A.Ş.", location: null }); // only the extraction knows the place
    await prepare(company, run.run_id);
    await prepare(linkedin, run.run_id);
    await applying(company, run.run_id, { site: "lever" });
    await expect(applying(linkedin, run.run_id, { now: minutes(20) })).rejects.toEqual(code("DUPLICATE"));
    expect(fx.app(linkedin)).toMatchObject({ status: "skipped", statusReason: "DUPLICATE" });
  });

  it("a LinkedIn posting whose form is elsewhere is not an Easy Apply", async () => {
    const run = fx.start("real");
    const appId = fx.posting({ site: "linkedin" }); // apply_url on greenhouse
    expect((await prepare(appId, run.run_id)).easy_apply).toBeNull();
    const own = fx.posting({ site: "linkedin", applyUrl: "https://www.linkedin.com/jobs/view/123456/" });
    expect((await prepare(own, run.run_id)).easy_apply).toMatchObject({ allowed: true });
  });
});
