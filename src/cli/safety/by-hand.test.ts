import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prepareApp } from "@/cli/commands/app";
import { RESOLVE_TARGETS } from "@/cli/commands/blocked";
import { type CliFixture, cliFixture, minutes, P } from "@/cli/testing";
import { markAppliedByOwner, resolveUncertainSubmit, setStatus } from "@/io/dashboard/application-actions";
import { loadApplicationDetail } from "@/io/dashboard/applications";
import { approveQueued } from "@/io/dashboard/queue-actions";
import { countApplicationsToday, insertEmail, listBlockedItems, listStatusEvents } from "@/io/db/repo";
import { classifyMail, pendingMails } from "@/io/mail/classify";
import { todayTotal } from "@/io/runs";

/** The owner applied on the site themselves: recorded, so the same job is never sent again (RULES §5). */

const code = (c: string) => expect.objectContaining({ code: c });
const SLOW = 120_000;

let fx: CliFixture;
beforeEach(() => {
  fx = cliFixture();
  fx.preflight();
});
afterEach(() => fx.cleanup());

const byHand = (appId: number, at = 10) => markAppliedByOwner(fx.db, P, appId, { now: minutes(at) });
const prepare = (appId: number, runId: number, at: number) => prepareApp(fx.db, P, fx.data(), { appId, runId, now: minutes(at) });

/** LinkedIn "Easy Apply": the agent cannot send it and leaves it to the owner. */
function easyApply() {
  const appId = fx.posting({ company: "Acme A.Ş.", applyUrl: null });
  fx.stop(appId, "OTHER_STOP", "LinkedIn Easy Apply: CV yüklenemiyor, elle başvur");
  return appId;
}

/** The same job on the company's Lever page, whose listing shows no place: only the extraction tells. */
const leverTwin = () => fx.posting({ company: "Acme", location: null, applyUrl: "https://jobs.lever.co/acme/77" });

describe("an application the owner made by hand", () => {
  it("is recorded on the blocked row, and its twin on Lever is not sent", async () => {
    const run = fx.start("real");
    const mine = easyApply();
    const twin = leverTwin();
    fx.ready(twin, run.run_id);

    expect(await byHand(mine)).toMatchObject({ ok: true });
    expect(fx.app(mine)).toMatchObject({ status: "applied", statusReason: "APPLIED_BY_OWNER", submittedAt: null });
    expect(listStatusEvents(fx.db, P, mine).at(-1)).toMatchObject({
      fromStatus: "blocked",
      toStatus: "applied",
      by: "user",
      reason: "APPLIED_BY_OWNER",
      createdAt: minutes(10).toISOString(),
    });
    expect(listBlockedItems(fx.db, P, { applicationId: mine })).toEqual([]);

    expect(() => fx.applying(twin, run.run_id, { site: "lever", now: minutes(11) })).toThrow(code("DUPLICATE"));
    expect(fx.app(twin)).toMatchObject({ status: "skipped", statusReason: "DUPLICATE" });
  });

  it("app prepare stops the twin too", async () => {
    const run = fx.start("real");
    const mine = easyApply();
    const twin = leverTwin();
    await byHand(mine);
    expect(prepare(twin, run.run_id, 11)).toMatchObject({ skipped: true, code: "DUPLICATE", duplicate_of: { application_id: mine } });
  });

  it("works for a queue item, closes what it waited for and ends its approval", async () => {
    const run = fx.start("real");
    const appId = fx.posting();
    fx.ready(appId, run.run_id);
    fx.stop(appId, "CAPTCHA");
    approveQueued(fx.db, P, appId, { now: minutes(8) });
    expect(await byHand(appId)).toMatchObject({ ok: true });
    expect(fx.app(appId)).toMatchObject({ status: "applied", statusReason: "APPLIED_BY_OWNER", queueApprovedBy: null });
    expect(listBlockedItems(fx.db, P, { applicationId: appId })).toEqual([]);
    expect(() => fx.applying(appId, run.run_id, { now: minutes(11) })).toThrow(code("ALREADY_APPLIED"));
  });

  it("is sent at the moment the owner clicked: a twin approved before that is asked again, later mail does not ask", async () => {
    const run = fx.start("real");
    const mine = easyApply();
    const other = fx.posting({ company: "Acme", location: "Ankara", extracted: { location: "Ankara" } });
    await byHand(mine, 10);
    expect(prepare(other, run.run_id, 11)).toMatchObject({ skipped: true, code: "POSSIBLE_DUPLICATE" });
    approveQueued(fx.db, P, other, { now: minutes(12) });
    fx.applyEvent(mine, { actor: "mail", kind: "mail", mailClass: "rejected" });
    expect(prepare(other, run.run_id, 13)).toMatchObject({ skipped: false });
  });

  it("after an uncertain submit of ours, the owner's own application is the later send", async () => {
    const { run, appId } = fx.pressed({ company: "Acme" });
    fx.stop(appId, "OTHER_STOP");
    const other = fx.posting({ company: "Acme", location: "Ankara", extracted: { location: "Ankara" } });
    prepare(other, run.run_id, 8);
    approveQueued(fx.db, P, other, { now: minutes(9) });
    expect(await byHand(appId, 10)).toMatchObject({ ok: true });
    expect(prepare(other, run.run_id, 11)).toMatchObject({ skipped: true, code: "POSSIBLE_DUPLICATE" });
  });

  it("does not use the daily limits", async () => {
    const run = fx.start("real");
    const mine = easyApply();
    await byHand(mine);
    expect(todayTotal(fx.db, P, minutes(20))).toBe(0);
    expect(countApplicationsToday(fx.db, { profile: P, now: minutes(20), timeZone: "Europe/Istanbul", companyNorm: "acme" })).toBe(0);
    const next = fx.posting();
    fx.ready(next, run.run_id);
    expect(fx.applying(next, run.run_id, { now: minutes(21) })).toMatchObject({ status: "applying" });
  });

  it("gets its mails: the receipt, the rejection, and a late one that must not go to another application", async () => {
    const mine = easyApply();
    const mail = (id: string, at: number, subject: string) =>
      insertEmail(fx.db, {
        profile: P,
        messageId: `<${id}@acme.test>`,
        fromAddr: "Acme <jobs@acme.com>",
        fromDomain: "acme.com",
        subject,
        text: "Acme",
        receivedAt: minutes(at),
      }).id;
    // The receipt came before the owner got to the dashboard.
    const receipt = mail("1", 9, "Acme: Backend Developer başvurunuz alındı");
    expect(pendingMails(P, 10, { db: fx.db })[0]!.candidates).toEqual([]);
    await byHand(mine, 10);
    const classify = (emailId: number, mailClass: "received" | "rejected" | "other") =>
      classifyMail(P, { emailId, mailClass, applicationId: mine, confidence: "high" }, { db: fx.db, now: minutes(15) });
    expect(await classify(receipt, "received")).toMatchObject({ application_id: mine, status_after: "applied", note: "RECEIPT_CONFIRMED" });
    expect(await classify(mail("2", 30, "Acme: Backend Developer"), "rejected")).toMatchObject({ application_id: mine, status_after: "rejected" });
    expect(await classify(mail("3", 40, "Acme: Backend Developer"), "other")).toMatchObject({ application_id: mine });
    expect(todayTotal(fx.db, P, minutes(50))).toBe(0);
  });

  it("repeating it changes nothing; other statuses are refused", async () => {
    const mine = easyApply();
    await byHand(mine);
    const before = listStatusEvents(fx.db, P, mine).length;
    expect(await byHand(mine, 12)).toMatchObject({ ok: true });
    expect(listStatusEvents(fx.db, P, mine)).toHaveLength(before);

    const { appId } = fx.pressed();
    expect(await byHand(appId)).toMatchObject({ ok: false }); // being submitted right now
    expect(fx.app(appId).status).toBe("applying");
    const scored = fx.posting();
    expect(await byHand(scored)).toMatchObject({ ok: false });
    expect(fx.app(scored).status).toBe("scored");
    expect(await markAppliedByOwner(fx.db, "nobody", mine)).toEqual({ ok: false, error: "Başvuru bulunamadı." });
  });

  it("the application page offers it for every blocked and queued row, next to the uncertain choices too", async () => {
    const blocked = easyApply();
    const queued = fx.posting({ score: 60 });
    const { appId: uncertain } = fx.pressed();
    fx.stop(uncertain, "OTHER_STOP");
    const scored = fx.posting();
    const offered = (id: number) => loadApplicationDetail(fx.db, P, id)!.canMarkApplied;
    expect([blocked, queued, uncertain, scored].map(offered)).toEqual([true, true, true, false]);
    // one button for one meaning
    expect(loadApplicationDetail(fx.db, P, queued)!.targets.map((t) => t.status)).not.toContain("applied");
    expect((await setStatus(fx.db, P, blocked, "applied")).ok).toBe(false);
    expect(await resolveUncertainSubmit(fx.db, P, uncertain, "applied", { now: minutes(9) })).toMatchObject({ ok: true });
    expect(fx.app(uncertain).statusReason).toBeNull();
  });
});

describe("only the owner records it", () => {
  it("the state machine refuses every other actor", () => {
    const mine = easyApply();
    for (const actor of ["agent", "system", "mail"]) {
      expect(() => fx.applyEvent(mine, { actor, kind: "applied_by_owner" } as never), actor).toThrow("ACTOR_NOT_ALLOWED");
    }
    expect(fx.app(mine).status).toBe("blocked");
  });

  it("the CLI has no way to do it", () => {
    expect(RESOLVE_TARGETS).toEqual(["retry", "queued", "skipped"]);
    const cli = path.resolve("src/cli");
    const sources = readdirSync(cli, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
    expect(sources.length).toBeGreaterThan(10);
    for (const f of sources) expect(readFileSync(path.join(cli, f), "utf8"), f).not.toMatch(/applied_by_owner|markAppliedByOwner/i);
  });

  it("through the CLI", () => {
    const mine = easyApply();
    const item = listBlockedItems(fx.db, P, { applicationId: mine })[0]!.id;
    expect(fx.jat("blocked", "resolve", P, "--item", String(item), "--to", "applied").status).not.toBe(0);
    expect(fx.app(mine).status).toBe("blocked");
  }, SLOW);
});
