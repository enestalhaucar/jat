import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prepareApp } from "@/cli/commands/app";
import { blacklistAdd } from "@/cli/commands/blacklist";
import { saveEvaluation } from "@/cli/commands/eval";
import { addJob, type AppliedElsewhereInput, checkJob, importAppliedElsewhere, recordAppliedElsewhere } from "@/cli/commands/job";
import { finishRun, runStatus } from "@/cli/commands/run";
import { type CliFixture, cliFixture, minutes, P } from "@/cli/testing";
import { makeJob } from "@/core/rules/testing";
import { markAppliedByOwner, resolveUncertainSubmit } from "@/io/dashboard/application-actions";
import { APPLIED_ELSEWHERE_LABEL, listApplications, loadApplicationDetail } from "@/io/dashboard/applications";
import { loadOverview } from "@/io/dashboard/overview";
import { approveQueued } from "@/io/dashboard/queue-actions";
import { countApplicationsToday, insertEmail, listBlockedItems, listStatusEvents } from "@/io/db/repo";
import { classifyMail } from "@/io/mail/classify";
import { matchableApplications } from "@/io/mail/applications";
import { todayTotal } from "@/io/runs";

/** A job the site shows as applied to: the owner sent it before JAT, so JAT never does (RULES §5). */

const code = (c: string) => expect.objectContaining({ code: c });
const SLOW = 120_000;

let fx: CliFixture;
beforeEach(() => {
  fx = cliFixture();
  fx.preflight();
});
afterEach(() => fx.cleanup());

const ACME: AppliedElsewhereInput = {
  site: "linkedin",
  url: "https://www.linkedin.com/jobs/view/4001/",
  company: "Acme A.Ş.",
  title: "Backend Developer",
  location: "İstanbul, Türkiye",
};
function record(over: Partial<AppliedElsewhereInput> = {}, at = 0) {
  const r = recordAppliedElsewhere(fx.db, P, fx.data(), { ...ACME, ...over }, minutes(at));
  if (!r.recorded) throw new Error(`not recorded: ${r.code}`);
  return r;
}
const prepare = (appId: number, runId: number, at: number) => prepareApp(fx.db, P, fx.data(), { appId, runId, now: minutes(at) });
const refused = (over: Partial<AppliedElsewhereInput>, c: string) => expect(() => record(over, 20)).toThrow(code(c));
/** The address `fx.posting({ n })` gives its job. */
const urlOf = (n: number) => `https://jobs.test/listing/${n}`;
const listed = (n: number): Partial<AppliedElsewhereInput> => ({ url: urlOf(n), company: `Firma${n} A.Ş.` });

describe("a job the site shows as applied to", () => {
  it("is created as sent, by the agent, with its own reason and the date the site shows", () => {
    const r = record({ applied_at: "2026-12-01" });
    expect(r).toMatchObject({ already: false, application_status: "applied", previous_status: null, applied_at: "2026-12-01" });
    expect(fx.app(r.application_id)).toMatchObject({
      status: "applied",
      statusReason: "APPLIED_ELSEWHERE",
      submittedAt: null,
      appliedElsewhereAt: "2026-11-30T21:00:00.000Z",
      notes: [{ by: "agent", text: "linkedin bu ilanı zaten başvurulmuş gösterdi: https://www.linkedin.com/jobs/view/4001/" }],
    });
    expect(listStatusEvents(fx.db, P, r.application_id)).toMatchObject([
      { fromStatus: null, toStatus: "found", by: "agent" },
      { fromStatus: "found", toStatus: "applied", by: "agent", reason: "APPLIED_ELSEWHERE", createdAt: minutes(0).toISOString() },
    ]);
  });

  it("job add and job check answer its twin on another site with duplicate", () => {
    const { job_id } = record();
    const twin = { url: "https://jobs.lever.co/acme/77", company: "Acme", title: "Backend Developer", location: "İstanbul" };
    expect(checkJob(fx.db, P, fx.data(), twin)).toMatchObject({ duplicate: true, job_id, application_status: "applied" });
    expect(addJob(fx.db, P, fx.data(), { site: "lever", ...twin })).toMatchObject({ duplicate: true, job_id });
  });

  it("a twin that was already being worked on is not sent", () => {
    const run = fx.start("real");
    // The company page shows no place, so only the extraction says it is the same opening.
    const twin = fx.posting({ company: "Acme", location: null, applyUrl: "https://jobs.lever.co/acme/77" });
    fx.ready(twin, run.run_id);
    record({}, 3);
    expect(() => fx.applying(twin, run.run_id, { site: "lever" })).toThrow(code("DUPLICATE"));
    expect(fx.app(twin)).toMatchObject({ status: "skipped", statusReason: "DUPLICATE" });
  });

  it("the same title at another or an unknown place waits for the owner, also when they approved it before", () => {
    const run = fx.start("real");
    const ankara = fx.posting({ company: "Acme", score: 60, location: "Ankara", extracted: { location: "Ankara" } });
    approveQueued(fx.db, P, ankara, { now: minutes(1) });
    record({ location: null }, 2);
    expect(prepare(ankara, run.run_id, 3)).toMatchObject({ skipped: true, status: "queued", code: "POSSIBLE_DUPLICATE" });
    expect(fx.app(ankara).queueApprovedBy).toBeNull();
    approveQueued(fx.db, P, ankara, { now: minutes(4) });
    expect(prepare(ankara, run.run_id, 5)).toMatchObject({ skipped: false });
  });

  it("uses no limit and no pause, and is not in the run's or the day's numbers", () => {
    const run = fx.start("real", { max: 1 });
    for (let i = 0; i < 3; i++) record({ url: `https://www.linkedin.com/jobs/view/500${i}/`, title: `Backend Developer ${i}`, applied_at: "2026-12-15" }, 1);
    expect(todayTotal(fx.db, P, minutes(2))).toBe(0);
    for (const by of [{ site: "linkedin" }, { companyNorm: "acme" }]) {
      expect(countApplicationsToday(fx.db, { profile: P, now: minutes(2), timeZone: "Europe/Istanbul", ...by })).toBe(0);
    }
    const live = runStatus(fx.db, P, fx.data(), minutes(2));
    expect(live).toMatchObject({ today_total: 0, remaining: { total: 1 }, run: { applied_elsewhere: 3 } });
    expect(live.run!.counts).not.toHaveProperty("applied");
    const overview = loadOverview(fx.db, P, { now: minutes(2) });
    expect(overview).toMatchObject({ today: { applied: 0 }, totals: [], totalApplications: 0, appliedElsewhere: 3 });

    const next = fx.posting();
    fx.ready(next, run.run_id);
    expect(fx.applying(next, run.run_id)).toMatchObject({ status: "applying" });
    expect(finishRun(fx.db, run.run_id, { reason: "limit", now: minutes(6) })).toMatchObject({ applied_elsewhere: 3, counts: { applying: 1 } });
  });

  it("repeating it changes nothing, also after a mail moved it; only a missing date is filled in", () => {
    const first = record();
    expect(first.applied_at).toBeNull();
    const history = () => listStatusEvents(fx.db, P, first.application_id);
    expect(record({}, 5)).toMatchObject({ already: true, application_id: first.application_id, previous_status: "applied", applied_at: null });
    expect(fx.app(first.application_id)).toMatchObject({ updatedAt: minutes(0).toISOString() });

    fx.applyEvent(first.application_id, { actor: "mail", kind: "mail", mailClass: "rejected" });
    const before = history().length;
    expect(record({ applied_at: "2026-12-02" }, 10)).toMatchObject({ already: true, application_status: "rejected", applied_at: "2026-12-02" });
    expect(record({ applied_at: "2026-10-01" }, 11)).toMatchObject({ already: true, applied_at: "2026-12-02" });
    expect(history()).toHaveLength(before);
    expect(fx.app(first.application_id).notes.map((n) => n.text)).toHaveLength(2);
  });
});

describe("a job JAT knows already", () => {
  it("found, scored, queued and skipped rows become sent; what they waited for is closed and an approval ends", () => {
    const run = fx.start("real");
    const scored = fx.posting({ n: 1 });
    const queued = fx.posting({ n: 2 });
    fx.ready(queued, run.run_id);
    fx.stop(queued, "CAPTCHA");
    approveQueued(fx.db, P, queued, { now: minutes(8) });
    const skipped = fx.posting({ n: 3, score: 10 });
    const at = (appId: number, n: number) => {
      const previous_status = fx.app(appId).status;
      expect(record(listed(n), 20)).toMatchObject({ already: false, application_id: appId, previous_status });
      expect(fx.app(appId)).toMatchObject({ status: "applied", statusReason: "APPLIED_ELSEWHERE", queueApprovedBy: null });
    };
    at(scored, 1);
    at(queued, 2);
    at(skipped, 3);
    expect(listBlockedItems(fx.db, P, { applicationId: queued })).toEqual([]);
    for (const id of [scored, queued, skipped]) expect(() => fx.applying(id, run.run_id, { now: minutes(21) })).toThrow(code("ALREADY_APPLIED"));
    expect(fx.start("real", { now: minutes(30), force: true })).toMatchObject({ resume: [], approved_queue: [] });
    expect(() =>
      saveEvaluation(fx.db, P, fx.data(), { jobId: fx.app(scored).jobId, extracted: makeJob(), score: 90, reasons: "x", now: minutes(31) }),
    ).toThrow(code("ALREADY_SCORED"));
  });

  it("is refused while JAT submits, when the submit is uncertain, and when JAT sent it", async () => {
    const { appId, p } = fx.pressed({ n: 1 });
    const unchanged = (c: string) => {
      const before = [fx.app(appId), listStatusEvents(fx.db, P, appId)];
      refused(listed(1), c);
      expect([fx.app(appId), listStatusEvents(fx.db, P, appId)]).toEqual(before);
    };
    unchanged("ILLEGAL_TRANSITION");
    fx.submitted(appId, p);
    unchanged("ALREADY_APPLIED");

    const other = fx.posting({ n: 2 });
    const run = fx.start("real", { force: true, now: minutes(10) });
    fx.ready(other, run.run_id, minutes(11));
    fx.applying(other, run.run_id, { now: minutes(12) });
    fx.stop(other, "OTHER_STOP", "x", { now: minutes(13) });
    refused(listed(2), "USER_DECISION_REQUIRED");
    expect(fx.app(other).statusReason).toBe("UNCERTAIN_SUBMIT");
    await resolveUncertainSubmit(fx.db, P, other, "queued", { now: minutes(14) });
    refused(listed(2), "USER_DECISION_REQUIRED"); // "Applied" there may be JAT's own click
    expect(fx.app(other).status).toBe("queued");
  });

  it("is refused on a form JAT filled: blocked before the submit, or a dry run", () => {
    const blocked = fx.posting({ n: 1 });
    fx.stop(blocked, "QUESTION_NOT_IN_BANK", "Shift work?");
    refused(listed(1), "USER_DECISION_REQUIRED");
    const dry = fx.posting({ n: 2 });
    fx.db.prepare("UPDATE applications SET status = 'dry' WHERE id = ?").run(dry);
    refused(listed(2), "USER_DECISION_REQUIRED");
    expect([fx.app(blocked).status, fx.app(dry).status]).toEqual(["blocked", "dry"]);
  });

  it("what the owner said themselves stays theirs", async () => {
    const appId = fx.posting({ n: 1, score: 60 });
    await markAppliedByOwner(fx.db, P, appId, { now: minutes(5) });
    expect(record({ ...listed(1), applied_at: "2026-12-01" }, 20)).toMatchObject({ already: true, applied_at: null });
    expect(fx.app(appId)).toMatchObject({ statusReason: "APPLIED_BY_OWNER", appliedElsewhereAt: null });
  });
});

describe("what is not recorded", () => {
  it("a blacklisted company or the current employer: its mails must not become relevant", async () => {
    await blacklistAdd(P, "company", "Globex");
    const answer = (company: string) => recordAppliedElsewhere(fx.db, P, fx.data(), { ...ACME, company });
    expect(answer("Globex Ltd.")).toEqual({ recorded: false, duplicate: false, blocked: true, code: "COMPANY_BLACKLISTED", detail: "Globex" });
    expect(answer("Şu Anki Şirket")).toMatchObject({ recorded: false, code: "CURRENT_EMPLOYER" });
    expect(matchableApplications(fx.db, P)).toEqual([]);
    expect(listApplications(fx.db, P).total).toBe(0);
  });

  it("wrong input", () => {
    refused({ url: "https://www.linkedin.com/my-items/saved-jobs/?cardType=APPLIED" }, "INVALID_URL");
    refused({ url: "javascript:alert(1)" }, "INVALID_URL");
    refused({ site: "monster" }, "INVALID_SITE");
    refused({ company: " " }, "INVALID_VALUE");
    for (const applied_at of ["2026-12-16", "2026-02-30", "3 hafta önce", ""]) refused({ applied_at }, "INVALID_VALUE");
    expect(listApplications(fx.db, P).total).toBe(0);
  });
});

describe("its mails", () => {
  const mail = (id: string, receivedAt: string) =>
    insertEmail(fx.db, {
      profile: P,
      messageId: `<${id}@acme.test>`,
      fromAddr: "Acme <jobs@acme.com>",
      fromDomain: "acme.com",
      subject: "Acme: Backend Developer",
      text: "Acme",
      receivedAt: new Date(receivedAt),
    }).id;

  it("a rejection older than the record but younger than the application is matched", async () => {
    const r = record({ applied_at: "2026-12-01" });
    const classify = (emailId: number) =>
      classifyMail(P, { emailId, mailClass: "rejected", applicationId: r.application_id, confidence: "high" }, { db: fx.db, now: minutes(5) });
    expect(await classify(mail("0", "2026-11-20T09:00:00.000Z"))).toMatchObject({ application_id: null, match_refused: "OLDER_THAN_APPLICATION" });
    expect(await classify(mail("1", "2026-12-08T09:00:00.000Z"))).toMatchObject({ application_id: r.application_id, status_after: "rejected", blacklisted: true });
    expect(todayTotal(fx.db, P, minutes(10))).toBe(0);
    // The owner still sees where it came from.
    expect(loadApplicationDetail(fx.db, P, r.application_id)).toMatchObject({ statusLabel: "red", appliedElsewhere: true });
  });

  it("are looked for from the applied date, or from the record when the site shows none", () => {
    fx.posting({ n: 1 });
    record({ ...listed(1) }, 20); // known to JAT before
    record({ applied_at: "2026-12-01" });
    const since = matchableApplications(fx.db, P).map((a) => [a.company, a.relevance.since, a.createdAt]);
    expect(since).toContainEqual(["Firma1 A.Ş.", minutes(20).toISOString(), minutes(20).toISOString()]);
    expect(since).toContainEqual(["Acme A.Ş.", "2026-11-30T21:00:00.000Z", "2026-11-30T21:00:00.000Z"]);
  });
});

describe("the dashboard", () => {
  it("names it, dates it by the application and keeps JAT's own rows apart", () => {
    const own = fx.posting();
    const { application_id } = record({ applied_at: "2026-12-01" });
    expect(APPLIED_ELSEWHERE_LABEL).toBe("JAT'tan önce, kendin başvurmuşsun");
    const rows = Object.fromEntries(listApplications(fx.db, P).rows.map((r) => [r.id, r]));
    expect(rows[application_id]).toMatchObject({ appliedElsewhere: true, date: "2026-11-30T21:00:00.000Z", statusLabel: "başvuruldu" });
    expect(rows[own]).toMatchObject({ appliedElsewhere: false });
    expect(listApplications(fx.db, P, { from: "2026-12-01", to: "2026-12-01" }).rows.map((r) => r.id)).toEqual([application_id]);
    const detail = loadApplicationDetail(fx.db, P, application_id)!;
    expect(detail).toMatchObject({ appliedElsewhere: true, canMarkApplied: false, statusReasonLabel: APPLIED_ELSEWHERE_LABEL });
    expect(detail.history[0]).toMatchObject({ byLabel: "ajan", reasonLabel: APPLIED_ELSEWHERE_LABEL });
  });
});

describe("import-applied", () => {
  const run = (items: unknown) => importAppliedElsewhere(fx.db, P, fx.data(), JSON.stringify(items), minutes(20));

  it("records every good item and says what happened to the rest; a second time everything is known", () => {
    const { appId, p } = fx.pressed({ n: 1 });
    fx.submitted(appId, p); // JAT's own application is on the site's list too
    fx.stop(fx.posting({ n: 2 }), "QUESTION_NOT_IN_BANK", "Shift work?");
    const items = [
      { ...ACME, applied_at: "2026-11-02" },
      { ...ACME, url: "https://tr.indeed.com/viewjob?jk=ab12", site: "indeed" }, // the same job twice
      { ...ACME, ...listed(1) },
      { ...ACME, ...listed(2) },
      { ...ACME, url: "https://www.linkedin.com/jobs/view/4002/", company: "Şu Anki Şirket" },
      { site: "linkedin", company: "Beta", title: "Dev" },
      "nonsense",
    ];
    const first = run(items);
    expect(first).toMatchObject({ total: 7, added: 1, known: 2, refused: 4 });
    expect(first.refused_items.map((r) => [r.item, r.company, r.code])).toEqual([
      [4, "Firma2 A.Ş.", "USER_DECISION_REQUIRED"],
      [5, "Şu Anki Şirket", "CURRENT_EMPLOYER"],
      [6, "Beta", "INVALID_ITEM"],
      [7, null, "INVALID_ITEM"],
    ]);
    expect(run(items)).toMatchObject({ added: 0, known: 3, refused: 4 });
  });

  it("refuses a file that is not a list, or too long", () => {
    expect(() => importAppliedElsewhere(fx.db, P, fx.data(), "{oops")).toThrow(code("INVALID_JSON"));
    expect(() => run({ items: [] })).toThrow(code("INVALID_JSON"));
    expect(() => run(Array.from({ length: 501 }, () => ACME))).toThrow(code("INVALID_VALUE"));
  });

  it("through the CLI, like the single command", () => {
    const args = ["job", "applied-elsewhere", P, "--site", "linkedin", "--url", ACME.url, "--company", ACME.company, "--title", ACME.title];
    expect(fx.jat(...args, "--applied-at", "2026-12-01")).toMatchObject({ status: 0, json: { recorded: true, already: false, applied_at: "2026-12-01" } });
    expect(fx.jat(...args)).toMatchObject({ status: 0, json: { already: true, applied_at: "2026-12-01" } });
    expect(fx.jat(...args, "--applied-at", "soon")).toMatchObject({ status: 2, json: { code: "INVALID_VALUE" } });
    const file = fx.file("applied.json", JSON.stringify([ACME]));
    expect(fx.jat("job", "import-applied", P, "--file", file)).toMatchObject({ status: 0, json: { total: 1, added: 0, known: 1, refused_items: [] } });
    expect(fx.jat("job", "import-applied", P, "--file", `${file}.no`)).toMatchObject({ status: 2, json: { code: "FILE_NOT_FOUND" } });
  }, SLOW);
});
