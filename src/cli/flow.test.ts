import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listApps, markDryDone, prepareApp, showApp, skipApp } from "@/cli/commands/app";
import { limitsFor } from "@/cli/commands/limits";
import { queueList } from "@/cli/commands/queue";
import { finishRun, PREFLIGHT_MAX_AGE_MS, runStatus } from "@/cli/commands/run";
import { recordSiteEvent } from "@/cli/commands/site";
import { type CliFixture, cliFixture, minutes, NOW, P } from "@/cli/testing";
import { makeJob } from "@/core/rules/testing";
import { applyTransition } from "@/io/applications/transitions";
import { listSkipped } from "@/io/dashboard/queue";
import { classifyEmail, countApplicationsToday, getRun, insertEmail, kvDelete, listBlockedItems, listStatusEvents, updateApplication } from "@/io/db/repo";

const HAS_TECTONIC = spawnSync("tectonic", ["--version"], { encoding: "utf8" }).status === 0;
const SLOW = 120_000;
const code = (c: string) => expect.objectContaining({ code: c });
const DAY = 24 * 60;

let fx: CliFixture;
beforeEach(() => {
  fx = cliFixture();
  fx.preflight();
});
afterEach(() => fx.cleanup());

const today = (now = minutes(30)) => countApplicationsToday(fx.db, { profile: P, now, timeZone: "Europe/Istanbul" });
const approve = (appId: number) => updateApplication(fx.db, P, appId, { queueApproval: { at: NOW, by: "user" } }, NOW);
/** prepare + stub build, ready for `applying`. */
const ready = (appId: number, runId: number, now?: Date) => {
  const p = fx.prepare(appId, runId, now ? { now } : {});
  fx.stubBuild(p);
  return p;
};
const submit = (appId: number, runId: number, now: Date, site?: string) => {
  const p = ready(appId, runId, now);
  fx.applying(appId, runId, { now, site });
  return fx.submitted(appId, p, { now });
};

describe("end to end through the CLI", () => {
  it(
    "add → eval auto → run start → prepare → cv build → applying → submitted → run end → show",
    () => {
      fx.preflight({ checked_at: new Date().toISOString() });
      const raw = fx.file("page.txt", "Java backend role.");
      const added = fx.jat("job", "add", P, "--site", "linkedin", "--url", "https://www.linkedin.com/jobs/view/77/", "--company", "../../x Şirket A.Ş.", "--title", "Backend Developer", "--location", "İstanbul", "--raw-text-file", raw);
      expect(added.status).toBe(0);
      const app = String(added.json.application_id);
      const extracted = fx.file("extracted.json", JSON.stringify(makeJob({ company: "x Şirket", apply_url: "https://boards.greenhouse.io/x/jobs/1" })));
      const saved = fx.jat("eval", "save", P, "--job", String(added.json.job_id), "--extracted-file", extracted, "--score", "84", "--reasons", "Java.");
      expect(saved.json).toMatchObject({ decision: "auto", status: "scored" });

      const started = fx.jat("run", "start", P, "--mode", "real", "--max", "3");
      expect(started).toMatchObject({
        status: 0,
        json: { mode: "real", remaining: { total: 3 }, resume: [{ application_id: Number(app), decision: "auto", score: 84 }], approved_queue: [], uncertain: [], silent_swept: 0, sites_closed: [] },
      });
      const run = String(started.json.run_id);

      const prepared = fx.jat("app", "prepare", P, "--app", app, "--run", run);
      expect(prepared.status).toBe(0);
      const p = prepared.json as Record<string, string>;
      expect(path.dirname(p.folder!)).toBe(path.join(fx.dataDir, P, "applications"));
      expect(path.basename(p.folder!)).toMatch(new RegExp(`^\\d{4}-\\d{2}-\\d{2}-x-sirket-a-s-${app}$`));

      if (HAS_TECTONIC) {
        expect(fx.jat("cv", "build", P, "--tex", p.cv_tex!, "--out", p.cv_pdf_target!).status).toBe(0);
      } else {
        fx.stubBuild(prepared.json as never);
      }
      expect(fx.jat("app", "applying", P, "--app", app, "--run", run, "--site", "greenhouse")).toMatchObject({
        status: 0,
        json: { ok: true, already: false, status: "applying", apply_site: "greenhouse" },
      });

      writeFileSync(p.evidence_path!, "png");
      const answers = fx.file("answers.json", JSON.stringify({ "Notice period": "1 ay" }));
      const args = ["app", "submitted", P, "--app", app, "--evidence", p.evidence_path!, "--answers-file", answers];
      expect(fx.jat(...args)).toMatchObject({ status: 0, json: { already: false, status: "applied" } });
      expect(fx.jat(...args)).toMatchObject({ status: 0, json: { already: true, status: "applied" } });

      expect(fx.jat("run", "status", P)).toMatchObject({ status: 0, json: { run: { open: true, counts: { applied: 1 } }, remaining: { total: 2 } } });
      expect(fx.jat("run", "end", run, "--reason", "no_jobs", "--note", "bitti")).toMatchObject({
        status: 0,
        json: { end_reason: "no_jobs", note: "bitti", counts: { applying: 1, applied: 1 }, already: false },
      });
      const shown = fx.jat("app", "show", P, "--app", app);
      expect(shown.json).toMatchObject({ status: "applied", answers: { "Notice period": "1 ay" }, evidence_path: p.evidence_path, mode: "real" });
      expect((shown.json.history as { to: string }[]).map((h) => h.to)).toEqual(["found", "scored", "applying", "applied"]);
      expect(fx.jat("app", "list", P, "--status", "applied").json).toMatchObject({ count: 1 });
    },
    SLOW,
  );

  it("there is no way to approve the queue from the CLI", () => {
    expect(fx.jat("queue", "approve", P, "--app", "1")).toMatchObject({ status: 2, json: { code: "USAGE" } });
    // No command module writes the approval; dev-seed (fake data) is the one exception.
    const dir = path.resolve("src/cli/commands");
    const writers = readdirSync(dir).filter((f) => !f.endsWith(".test.ts") && readFileSync(path.join(dir, f), "utf8").includes("queueApproval:"));
    expect(writers).toEqual(["dev-seed.ts"]);
  }, SLOW);
});

describe("run start", () => {
  it("refuses without a complete green preflight of the last 24 h", () => {
    fx.preflight({ ok: false, problems: [{ code: "ZERO_SALARY", file: "profile.yaml", path: "salary.TRY.net", message_tr: "x" }] });
    expect(() => fx.start("real")).toThrow(expect.objectContaining({ code: "PREFLIGHT_REQUIRED", details: expect.objectContaining({ state: "red" }) }));
    fx.preflight({ skipped: ["cv"] });
    expect(() => fx.start("real")).toThrow(expect.objectContaining({ details: expect.objectContaining({ state: "incomplete" }) }));
    fx.preflight({ checked_at: new Date(NOW.getTime() - PREFLIGHT_MAX_AGE_MS - 1).toISOString() });
    expect(() => fx.start("real")).toThrow(expect.objectContaining({ details: expect.objectContaining({ state: "stale" }) }));
    kvDelete(fx.db, P, "preflight");
    expect(() => fx.start("real")).toThrow(expect.objectContaining({ details: expect.objectContaining({ state: "missing" }) }));
    expect(fx.jat("run", "start", P, "--mode", "real")).toMatchObject({ status: 2, json: { code: "PREFLIGHT_REQUIRED" } });
  }, SLOW);

  it("an interrupted submit goes to the owner, is never resumed and never retried", () => {
    const first = fx.start("real");
    const appId = fx.posting();
    const p = ready(appId, first.run_id);
    fx.applying(appId, first.run_id);

    // the session died between the click and `submitted`; the next day a new run starts
    const tomorrow = minutes(DAY);
    fx.preflight({ checked_at: tomorrow.toISOString() });
    const second = fx.start("real", { now: tomorrow });
    expect(second.uncertain).toMatchObject([{ application_id: appId, status: "blocked", status_reason: "UNCERTAIN_SUBMIT" }]);
    expect(second.resume).toEqual([]);
    expect(second.approved_queue).toEqual([]);
    expect(second.superseded_runs).toEqual([first.run_id]);
    expect(listBlockedItems(fx.db, P)).toMatchObject([{ applicationId: appId, type: "other" }]);

    for (const attempt of [
      () => fx.prepare(appId, second.run_id),
      () => fx.applying(appId, second.run_id),
      () => fx.submitted(appId, p),
    ]) {
      expect(attempt).toThrow();
    }
    expect(fx.app(appId)).toMatchObject({ status: "blocked", statusReason: "UNCERTAIN_SUBMIT" });
    // the attempt still counts for the day it was made
    expect(today()).toBe(1);

    // "we received your application" settles it (P10)
    applyTransition(fx.db, P, appId, { actor: "mail", kind: "mail", mailClass: "received" }, { now: tomorrow });
    expect(fx.app(appId).status).toBe("applied");
  });

  it("refuses a second run while one is open, unless --force or 12 h old", () => {
    const first = fx.start("real");
    expect(() => fx.start("real", { now: minutes(60) })).toThrow(expect.objectContaining({ code: "RUN_ALREADY_OPEN" }));
    const forced = fx.start("dry", { now: minutes(60), force: true });
    expect(getRun(fx.db, P, first.run_id)).toMatchObject({ endReason: "superseded" });
    const appId = fx.posting();
    expect(() => fx.prepare(appId, first.run_id)).toThrow(code("RUN_ENDED"));
    const third = fx.start("real", { now: minutes(60 + 12 * 60) });
    expect(third.superseded_runs).toEqual([forced.run_id]);
  });

  it("lists auto work by score and approved queue items separately; closed postings are left out", () => {
    const low = fx.posting({ score: 72 });
    const high = fx.posting({ score: 91 });
    const waiting = fx.posting({ score: 60 });
    const approved = fx.posting({ score: 61 });
    const closed = fx.posting({ score: 80 });
    fx.db.prepare("UPDATE jobs SET closed = 1 WHERE id = ?").run(fx.app(closed).jobId);
    approve(approved);
    const r = fx.start("real");
    expect(r.resume.map((a) => a.application_id)).toEqual([high, low]);
    expect(r.approved_queue.map((a) => a.application_id)).toEqual([approved]);
    expect(queueList(fx.db, P).items.map((i) => i.application_id)).toEqual([approved, waiting]);
    expect(queueList(fx.db, P, { approved: true })).toMatchObject({ count: 1, items: [{ application_id: approved, approved: true }] });
    expect(() => fx.prepare(waiting, r.run_id)).toThrow(code("QUEUE_NOT_APPROVED"));
    expect(fx.prepare(approved, r.run_id).already_prepared).toBe(false);
  });

  it("sweeps applications without an answer for 30 days; a later mail counts as movement", () => {
    const run = fx.start("real");
    const quiet = fx.posting();
    const answered = fx.posting();
    submit(quiet, run.run_id, minutes(5));
    submit(answered, run.run_id, minutes(10));
    // a receipt does not change the status, but the company did answer
    const mail = insertEmail(fx.db, { profile: P, messageId: "<1@acme.test>", receivedAt: minutes(20 * DAY), subject: "Başvurunuz alındı" });
    classifyEmail(fx.db, P, mail.id, { class: "received", confidence: 1, applicationId: answered });
    const later = minutes(31 * DAY);
    fx.preflight({ checked_at: later.toISOString() });
    expect(fx.start("real", { now: later }).silent_swept).toBe(1);
    expect(fx.app(quiet)).toMatchObject({ status: "silent", statusReason: "NO_RESPONSE_30_DAYS" });
    expect(fx.app(answered).status).toBe("applied");
  });
});

describe("run end and status", () => {
  it("counts what happened in the run, not the owner's dashboard changes; ending twice keeps the first end", () => {
    expect(runStatus(fx.db, P, fx.data())).toEqual({ run: null, today_total: 0 });
    const run = fx.start("real");
    const a = fx.posting({ now: minutes(1) });
    const b = fx.posting({ now: minutes(1), score: 60 });
    submit(a, run.run_id, minutes(5));
    applyTransition(fx.db, P, b, { actor: "user", kind: "user_set", status: "skipped" }, { now: minutes(6) });
    const live = runStatus(fx.db, P, fx.data(), minutes(7));
    expect(live).toMatchObject({ run: { open: true, counts: { found: 2, scored: 1, queued: 1, applying: 1, applied: 1 } }, remaining: { total: 14 } });
    expect(live.run?.counts).not.toHaveProperty("skipped");
    expect(finishRun(fx.db, run.run_id, { reason: "limit", now: minutes(8) })).toMatchObject({ already: false, end_reason: "limit", counts: { applied: 1 } });
    expect(finishRun(fx.db, run.run_id, { reason: "error", now: minutes(9) })).toMatchObject({ already: true, end_reason: "limit" });
    expect(() => finishRun(fx.db, 99, { reason: "done" })).toThrow(code("RUN_NOT_FOUND"));
  });
});

describe("skip reasons of a run", () => {
  it("counts evaluation codes and later skips inside the run, not the owner's or an earlier run's", () => {
    fx.posting({ score: 20, now: minutes(-30) }); // before the run
    const run = fx.start("real");
    const at = (n: number) => ({ now: minutes(n) });
    fx.posting({ ...at(1), score: 10 });
    fx.posting({ ...at(2), extracted: { required_years_min: 12, required_years_max: 15 } });
    fx.posting({ ...at(3), extracted: { required_years_min: 12, required_years_max: 15, role_family: "ios", tech_stack: ["Swift"] } });
    const contradicted = fx.posting(at(4));
    skipApp(fx.db, P, { appId: contradicted, reason: "posting_contradicts", note: "US only", now: minutes(5) });
    const mine = fx.posting({ ...at(4), score: 60 });
    applyTransition(fx.db, P, mine, { actor: "user", kind: "user_set", status: "skipped" }, at(6));

    const expected = { SENIORITY_ABOVE_RANGE: 2, POSTING_CONTRADICTS: 1, SCORE_BELOW_REVIEW: 1, TECH_NO_OVERLAP: 1 };
    const live = runStatus(fx.db, P, fx.data(), minutes(7)).run!;
    expect(live.counts.skipped).toBe(4);
    expect(live.skip_reasons).toMatchObject(expected);
    expect(Object.keys(live.skip_reasons)[0]).toBe("SENIORITY_ABOVE_RANGE");

    const ended = finishRun(fx.db, run.run_id, { reason: "no_jobs", now: minutes(8) });
    expect(ended.skip_reasons).toEqual(live.skip_reasons);
    fx.posting({ ...at(9), score: 5 }); // after the run
    expect(finishRun(fx.db, run.run_id, { reason: "done", now: minutes(10) })).toMatchObject({ already: true });
    expect(runStatus(fx.db, P, fx.data(), minutes(11)).run!.skip_reasons).toEqual(live.skip_reasons);
  });

  it("a posting skipped twice counts once, under its last reason; a run without skips has none", () => {
    const run = fx.start("real");
    expect(runStatus(fx.db, P, fx.data(), minutes(1)).run!.skip_reasons).toEqual({});
    const appId = fx.posting({ now: minutes(1), score: 10 });
    applyTransition(fx.db, P, appId, { actor: "user", kind: "user_set", status: "queued" }, { now: minutes(2) });
    applyTransition(fx.db, P, appId, { actor: "agent", kind: "skip", reason: "JOB_CLOSED" }, { now: minutes(3) });
    expect(finishRun(fx.db, run.run_id, { reason: "done", now: minutes(4) })).toMatchObject({ counts: { skipped: 1 }, skip_reasons: { JOB_CLOSED: 1 } });
  });
});

describe("dry run", () => {
  it("does not count against the limits and a later real run can apply", () => {
    const dry = fx.start("dry");
    const appId = fx.posting();
    const p = ready(appId, dry.run_id);
    expect(() => fx.applying(appId, dry.run_id)).toThrow(code("REAL_RUN_REQUIRED"));
    writeFileSync(p.evidence_path, "png");
    const done = markDryDone(fx.db, P, { appId, runId: dry.run_id, evidence: p.evidence_path, now: minutes(5) });
    expect(done).toMatchObject({ status: "dry", already: false });
    expect(markDryDone(fx.db, P, { appId, runId: dry.run_id, now: minutes(6) })).toMatchObject({ already: true });
    expect(fx.app(appId)).toMatchObject({ mode: "dry", status: "dry" });
    expect(today()).toBe(0);
    finishRun(fx.db, dry.run_id, { reason: "done", now: minutes(7) });

    const real = fx.start("real", { now: minutes(10) });
    expect(real.resume.map((a) => a.application_id)).toEqual([appId]);
    expect(real.remaining.total).toBe(15);
    expect(() => markDryDone(fx.db, P, { appId: fx.posting(), runId: real.run_id })).toThrow(code("DRY_RUN_REQUIRED"));
    const again = fx.prepare(appId, real.run_id, { force: true });
    fx.stubBuild(again);
    fx.applying(appId, real.run_id, { now: minutes(12) });
    fx.submitted(appId, again, { now: minutes(13) });
    expect(fx.app(appId)).toMatchObject({ mode: "real", status: "applied" });
    expect(today()).toBe(1);
  });

  it("an approved queue item that went through a dry run stays out of the resume list", () => {
    const dry = fx.start("dry");
    const appId = fx.posting({ score: 60 });
    approve(appId);
    ready(appId, dry.run_id);
    markDryDone(fx.db, P, { appId, runId: dry.run_id, now: minutes(5) });
    const real = fx.start("real", { now: minutes(10), force: true });
    expect(real.resume).toEqual([]);
    expect(real.approved_queue.map((a) => a.application_id)).toEqual([appId]);
  });
});

describe("app prepare", () => {
  it("creates the folder with cv.tex and job.json and keeps the edited CV unless --force", async () => {
    const run = fx.start("real");
    const appId = fx.posting({ company: "Acme Teknoloji A.Ş." });
    const p = fx.prepare(appId, run.run_id);
    expect(path.basename(p.folder)).toBe(`2026-12-15-acme-teknoloji-a-s-${appId}`);
    const master = readFileSync(path.join(fx.profilesDir, P, "cv", "main.tex"), "utf8");
    expect(readFileSync(p.cv_tex, "utf8")).toBe(master);
    expect(JSON.parse(readFileSync(path.join(p.folder, "job.json"), "utf8"))).toMatchObject({
      company: "Acme Teknoloji A.Ş.",
      source_site: "linkedin",
      raw_text: "Java and Spring Boot backend services.",
      evaluation: { score: 82, score_reasons: "Java backend, fits." },
    });
    expect(p).toMatchObject({
      already_prepared: false,
      cv_pdf_target: path.join(p.folder, "cv.pdf"),
      cover_path: path.join(p.folder, "cover.md"),
      evidence_path: path.join(p.folder, "confirmation.png"),
      salary: { TRY: { basis: "net", period: "monthly" }, USD: { basis: "gross", period: "yearly" }, EUR: { basis: "gross", period: "yearly" } },
      email: fx.data().profile.email,
      email_aliases: [],
      answers: { notice_period: "1 ay" },
    });
    expect(fx.app(appId).folder).toBe(path.join(P, "applications", path.basename(p.folder)));

    writeFileSync(p.cv_tex, "% tailored");
    writeFileSync(p.cover_path, "cover");
    // the next day: same folder, nothing lost
    await fx.setProfile({ path: "email_aliases", value: '["indeed.account@example.test"]' });
    const again = fx.prepare(appId, run.run_id, { now: minutes(DAY) });
    expect(again.email_aliases).toEqual(["indeed.account@example.test"]);
    expect(again).toMatchObject({ already_prepared: true, folder: p.folder });
    expect(readFileSync(p.cv_tex, "utf8")).toBe("% tailored");
    fx.prepare(appId, run.run_id, { force: true });
    expect(readFileSync(p.cv_tex, "utf8")).toBe(master);
    expect(readFileSync(p.cover_path, "utf8")).toBe("cover");
  });

  it("the same apply URL from two sites: exactly one is applied to", () => {
    const run = fx.start("real");
    const applyUrl = "https://boards.greenhouse.io/acme/jobs/9";
    const older = fx.posting({ company: "Acme", applyUrl });
    const newer = fx.posting({ company: "Acme Global Hiring", applyUrl });
    const prepare = (appId: number) => prepareApp(fx.db, P, fx.data(), { appId, runId: run.run_id, now: minutes(1) });
    expect(prepare(newer)).toMatchObject({ skipped: true, code: "DUPLICATE", duplicate_of: { application_id: older } });
    expect(fx.app(newer)).toMatchObject({ status: "skipped", statusReason: "DUPLICATE" });
    expect(prepare(older)).toMatchObject({ skipped: false });
  });

  it("the older row yields when the newer one was already submitted", () => {
    const run = fx.start("real");
    const applyUrl = "https://boards.greenhouse.io/acme/jobs/9";
    const older = fx.posting({ company: "Acme", applyUrl: null });
    const newer = fx.posting({ company: "Acme Global Hiring", applyUrl });
    submit(newer, run.run_id, minutes(5));
    fx.db.prepare("UPDATE jobs SET apply_url = ? WHERE id = ?").run(applyUrl, fx.app(older).jobId);
    expect(prepareApp(fx.db, P, fx.data(), { appId: older, runId: run.run_id, now: minutes(9) })).toMatchObject({
      skipped: true,
      code: "DUPLICATE",
      duplicate_of: { application_id: newer, application_status: "applied" },
    });
  });

  it("a company blacklisted after scoring and a closed posting are skipped", () => {
    const run = fx.start("real");
    const listed = fx.posting({ company: "Kötü Şirket" });
    writeFileSync(path.join(fx.profilesDir, P, "blacklist.yaml"), 'companies: ["Kötü Şirket A.Ş."]\njobs: []\nkeywords: []\n');
    expect(prepareApp(fx.db, P, fx.data(), { appId: listed, runId: run.run_id })).toMatchObject({
      skipped: true,
      code: "BLACKLISTED",
      reason_code: "COMPANY_BLACKLISTED",
    });
    const closed = fx.posting();
    fx.db.prepare("UPDATE jobs SET closed = 1 WHERE id = ?").run(fx.app(closed).jobId);
    expect(prepareApp(fx.db, P, fx.data(), { appId: closed, runId: run.run_id })).toMatchObject({ skipped: true, code: "JOB_CLOSED" });
    expect(() => fx.prepare(999, run.run_id)).toThrow(code("APPLICATION_NOT_FOUND"));
    expect(() => fx.prepare(listed, 999)).toThrow(code("RUN_NOT_FOUND"));
  });
});

describe("app skip", () => {
  const skip = (appId: number, over: Partial<Parameters<typeof skipApp>[2]> = {}) =>
    skipApp(fx.db, P, { appId, reason: "posting_contradicts", note: "Formda: US citizens only", now: minutes(3), ...over });

  it("skips a prepared auto job with a note; repeating changes nothing; the dashboard shows the reason", () => {
    const run = fx.start("real");
    const appId = fx.posting();
    fx.prepare(appId, run.run_id);
    expect(skip(appId)).toEqual({ ok: true, already: false, application_id: appId, status: "skipped", status_reason: "POSTING_CONTRADICTS" });
    expect(skip(appId, { reason: "job_closed" })).toMatchObject({ already: true, status_reason: "POSTING_CONTRADICTS" });
    expect(fx.app(appId).notes.map((n) => n.text)).toEqual(["Formda: US citizens only"]);
    expect(listStatusEvents(fx.db, P, appId).at(-1)).toMatchObject({ fromStatus: "scored", toStatus: "skipped", reason: "POSTING_CONTRADICTS", by: "agent" });
    expect(listSkipped(fx.db, P).rows[0]!.reasons).toEqual([
      { code: "POSTING_CONTRADICTS", label: "başvuru sayfasındaki şart kriterlere uymuyor" },
    ]);
    expect(() => fx.applying(appId, run.run_id)).toThrow(code("FINAL_STATUS"));
    expect(today()).toBe(0);
  });

  it("needs a short note for a contradiction, not for a closed job", () => {
    const appId = fx.posting();
    expect(() => skip(appId, { note: "  " })).toThrow(code("INVALID_VALUE"));
    expect(() => skip(appId, { note: "x".repeat(501) })).toThrow(code("INVALID_VALUE"));
    expect(fx.app(appId).status).toBe("scored");
    expect(skip(appId, { reason: "job_closed", note: null })).toMatchObject({ status_reason: "JOB_CLOSED" });
    expect(fx.app(appId).notes.map((n) => n.text)).toEqual(["İlan kapanmış"]);
  });

  it("works after a dry run of an auto job, not on queue items, approved or tried dry", () => {
    const dry = fx.start("dry");
    const [auto, approved, waiting] = [fx.posting(), fx.posting({ score: 60 }), fx.posting({ score: 60 })];
    approve(approved);
    for (const id of [auto, approved]) {
      ready(id, dry.run_id);
      if (id === approved) expect(() => skip(id)).toThrow(code("USER_DECISION_REQUIRED"));
      markDryDone(fx.db, P, { appId: id, runId: dry.run_id, now: minutes(2) });
    }
    expect(skip(auto)).toMatchObject({ status: "skipped" });
    for (const id of [approved, waiting]) expect(() => skip(id)).toThrow(code("USER_DECISION_REQUIRED"));
    expect(fx.app(approved)).toMatchObject({ status: "dry", queueApprovedBy: "user" });
  });

  it("is refused once the submit was pressed, and after it", () => {
    const run = fx.start("real");
    const appId = fx.posting();
    const p = ready(appId, run.run_id);
    fx.applying(appId, run.run_id);
    expect(() => skip(appId)).toThrow(code("ILLEGAL_TRANSITION"));
    expect(fx.app(appId).status).toBe("applying");
    fx.submitted(appId, p);
    expect(() => skip(appId)).toThrow(code("ALREADY_APPLIED"));
  });

  it("through the CLI", () => {
    const appId = String(fx.posting());
    const run = (...args: string[]) => fx.jat("app", "skip", P, "--app", appId, ...args);
    expect(run("--reason", "other", "--note", "x")).toMatchObject({ status: 2, json: { code: "USAGE" } });
    expect(run("--reason", "posting_contradicts")).toMatchObject({ status: 2, json: { code: "INVALID_VALUE" } });
    expect(run("--reason", "posting_contradicts", "--note", "US only")).toMatchObject({ status: 0, json: { status: "skipped", already: false } });
  }, SLOW);
});

describe("app applying", () => {
  it("needs the folder and a passing build of the current cv.tex in the folder", () => {
    const run = fx.start("real");
    const appId = fx.posting();
    expect(() => fx.applying(appId, run.run_id)).toThrow(code("NOT_PREPARED"));
    const p = fx.prepare(appId, run.run_id);
    expect(() => fx.applying(appId, run.run_id)).toThrow(code("CV_NOT_BUILT"));
    fx.stubBuild(p);
    appendFileSync(p.cv_tex, "% edited after the build\n");
    expect(() => fx.applying(appId, run.run_id)).toThrow(code("CV_BUILD_STALE"));
    expect(fx.app(appId).status).toBe("scored");
    expect(today()).toBe(0);
    fx.stubBuild(p);
    expect(fx.applying(appId, run.run_id)).toMatchObject({ already: false });
    expect(fx.applying(appId, run.run_id)).toMatchObject({ already: true });
    expect(today()).toBe(1);
  });

  it("refuses a CV with a fact the master CV does not have", () => {
    const run = fx.start("real");
    const appId = fx.posting();
    const p = fx.prepare(appId, run.run_id);
    writeFileSync(p.cv_tex, readFileSync(p.cv_tex, "utf8").replace("Docker, Kafka, Git", "Docker, Kubernetes, Kafka, Git"));
    fx.stubBuild(p);
    expect(() => fx.applying(appId, run.run_id)).toThrow(code("CV_FABRICATION"));
  });

  it("enforces the company limit, the run's --max and a site closed by a CAPTCHA", () => {
    const run = fx.start("real", { max: 3 });
    const company = (n: number) => fx.posting({ company: "Acme", title: `Backend Developer ${n}` });
    submit(company(1), run.run_id, minutes(5));
    submit(company(2), run.run_id, minutes(10));
    const third = company(3);
    ready(third, run.run_id);
    expect(() => fx.applying(third, run.run_id, { now: minutes(15) })).toThrow(code("COMPANY_DAILY_REACHED"));

    const other = fx.posting();
    ready(other, run.run_id);
    recordSiteEvent(fx.db, P, { site: "indeed", type: "captcha", now: minutes(15) });
    expect(() => fx.applying(other, run.run_id, { site: "indeed", now: minutes(16) })).toThrow(code("SITE_CLOSED_CAPTCHA"));
    fx.applying(other, run.run_id, { now: minutes(17) });
    const last = fx.posting();
    ready(last, run.run_id);
    expect(() => fx.applying(last, run.run_id, { now: minutes(20) })).toThrow(code("RUN_MAX_REACHED"));
  });
});

describe("app submitted", () => {
  const applied = () => {
    const run = fx.start("real");
    const appId = fx.posting();
    const p = ready(appId, run.run_id);
    fx.applying(appId, run.run_id);
    return { appId, p };
  };

  it("stores evidence, answers and the CV; the second call changes nothing", () => {
    const { appId, p } = applied();
    writeFileSync(p.cover_path, "cover");
    expect(fx.submitted(appId, p)).toMatchObject({ already: false, status: "applied", submitted_at: minutes(6).toISOString() });
    const before = fx.app(appId);
    expect(before.evidencePath).toBe(path.join(before.folder!, "confirmation.png"));
    expect(before.coverPath).toBe(path.join(before.folder!, "cover.md"));
    expect(JSON.parse(readFileSync(path.join(p.folder, "answers.json"), "utf8"))).toEqual({ "Notice period": "1 ay" });
    expect(fx.submitted(appId, p, { now: minutes(60), evidence: "/nowhere.png" })).toMatchObject({ already: true });
    expect(fx.app(appId)).toEqual(before);
    expect(listStatusEvents(fx.db, P, appId).map((e) => e.toStatus)).toEqual(["found", "scored", "applying", "applied"]);
  });

  it("rejects evidence outside the folder, through a link, or missing", () => {
    const { appId, p } = applied();
    const outside = fx.file("outside.png", "png");
    expect(() => fx.submitted(appId, p, { evidence: outside })).toThrow(code("PATH_NOT_ALLOWED"));
    expect(() => fx.submitted(appId, p, { evidence: path.join(p.folder, "..", "x.png") })).toThrow(code("PATH_NOT_ALLOWED"));
    const link = path.join(p.folder, "link.png");
    symlinkSync(outside, link);
    expect(() => fx.submitted(appId, p, { evidence: link })).toThrow(code("PATH_NOT_ALLOWED"));
    expect(() => fx.submitted(appId, p, { evidence: path.join(p.folder, "none.png") })).toThrow(code("FILE_NOT_FOUND"));
    expect(() => fx.submitted(appId, p, { evidence: p.folder })).toThrow(code("PATH_NOT_ALLOWED"));
    expect(fx.app(appId).status).toBe("applying");
    expect(existsSync(path.join(p.folder, "answers.json"))).toBe(false);
  });

  it("rejects a cv.tex that is no longer the one that was sent, and a submit without applying", () => {
    const { appId, p } = applied();
    const sent = readFileSync(p.cv_tex, "utf8");
    appendFileSync(p.cv_tex, "% later\n");
    fx.stubBuild(p); // rebuilding does not make it the CV that was sent
    expect(() => fx.submitted(appId, p)).toThrow(code("CV_BUILD_STALE"));
    writeFileSync(p.cv_tex, sent);
    expect(fx.submitted(appId, p)).toMatchObject({ status: "applied" });

    const other = fx.posting();
    mkdirSync(path.join(fx.root, "x"), { recursive: true });
    expect(() => fx.submitted(other, p)).toThrow(code("NOT_APPLYING"));
  });

  it("a later mail moves the application; show and list report it", () => {
    const { appId, p } = applied();
    fx.submitted(appId, p);
    applyTransition(fx.db, P, appId, { actor: "mail", kind: "mail", mailClass: "interview" }, { now: minutes(DAY) });
    expect(showApp(fx.db, P, appId)).toMatchObject({ status: "interview", cv_pdf: p.cv_pdf_target, history: expect.arrayContaining([expect.objectContaining({ to: "interview", by: "mail" })]) });
    expect(listApps(fx.db, P, ["interview"])).toMatchObject({ count: 1, items: [{ application_id: appId }] });
  });
});

describe("limits check", () => {
  const check = (site: string, company?: string, now = minutes(20)) =>
    limitsFor(fx.db, P, { site, company, settings: fx.data().profile, now, random: () => 0.5 });

  it("answers with the wait since the last submit at the site, and the denial code", () => {
    const run = fx.start("real");
    submit(fx.posting({ company: "Acme" }), run.run_id, minutes(19));
    expect(check("greenhouse")).toEqual({ allowed: true, wait_seconds: 180, delay_seconds: 240 });
    expect(check("indeed")).toMatchObject({ allowed: true, wait_seconds: 0 });
    submit(fx.posting({ company: "Acme Teknoloji", title: "Java Developer" }), run.run_id, minutes(19), "indeed");
    expect(check("indeed", "ACME A.Ş.")).toMatchObject({ allowed: false, code: "COMPANY_DAILY_REACHED", reset_at: "2026-12-15T21:00:00.000Z" });
  });

  it("a used-up daily total still says that the site is closed", () => {
    const { profile } = fx.data();
    const settings = { ...profile, limits: { ...profile.limits, daily_total: 0 } };
    const at = minutes(20);
    const ask = () => limitsFor(fx.db, P, { site: "indeed", settings, now: at });
    expect(ask()).toEqual({ allowed: false, code: "DAILY_TOTAL_REACHED", reset_at: "2026-12-15T21:00:00.000Z" });
    recordSiteEvent(fx.db, P, { site: "indeed", type: "captcha", now: minutes(19) });
    expect(ask()).toMatchObject({ code: "DAILY_TOTAL_REACHED", site_closed: { code: "SITE_CLOSED_CAPTCHA", reset_at: "2026-12-15T21:00:00.000Z" } });
  });

  it("one CAPTCHA closes the site: limits check exits 0 with the code, run start lists it", () => {
    expect(fx.jat("site", "event", P, "--site", "indeed", "--type", "captcha").status).toBe(0);
    expect(fx.jat("limits", "check", P, "--site", "indeed")).toMatchObject({ status: 0, json: { allowed: false, code: "SITE_CLOSED_CAPTCHA" } });
    expect(fx.jat("limits", "check", P, "--site", "glassdoor", "--company", "Acme")).toMatchObject({ status: 0, json: { allowed: true, wait_seconds: 0 } });
    expect(fx.jat("wait", P, "--site", "indeed")).toMatchObject({ status: 0, json: { waited_seconds: 0, allowed: false } });
    const now = new Date();
    fx.preflight({ checked_at: now.toISOString() });
    const r = fx.start("real", { now });
    expect(r.sites_closed).toMatchObject([{ site: "indeed", code: "SITE_CLOSED_CAPTCHA" }]);
    expect(r.remaining.per_site).toMatchObject({ indeed: 0, glassdoor: 10 });
    expect(r.remaining.per_site).not.toHaveProperty("linkedin");
  }, SLOW);
});
