import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { markDryDone, prepareApp } from "@/cli/commands/app";
import { type CliFixture, cliFixture, minutes, NOW, P } from "@/cli/testing";
import { resolveUncertainSubmit, setStatus } from "@/io/dashboard/application-actions";
import { approveQueued } from "@/io/dashboard/queue-actions";
import { listBlockedItems } from "@/io/db/repo";

/** A queue approval covers one submit (RULES §8). */

let fx: CliFixture;
beforeEach(() => {
  fx = cliFixture();
  fx.preflight();
});
afterEach(() => fx.cleanup());

describe("an approval is used once", () => {
  const approvedItem = () => {
    const appId = fx.posting({ score: 60 });
    expect(approveQueued(fx.db, P, appId, { now: NOW })).toMatchObject({ ok: true });
    return appId;
  };
  const approval = (appId: number) => ({ at: fx.app(appId).queueApprovedAt, by: fx.app(appId).queueApprovedBy });
  const NONE = { at: null, by: null };

  it("a CAPTCHA on an approved item needs a new approval, every time", () => {
    const appId = approvedItem();
    fx.stop(appId, "CAPTCHA");
    expect(fx.app(appId).status).toBe("queued");
    expect(approval(appId)).toEqual(NONE);
    approveQueued(fx.db, P, appId, { now: minutes(8) });
    fx.stop(appId, "CAPTCHA", "x", { now: minutes(9) }); // the same reason again
    expect(approval(appId)).toEqual(NONE);
    expect(fx.start("real", { now: minutes(10) }).approved_queue).toEqual([]);
  });

  it("an uncertain submit put back into the queue is not approved", async () => {
    const run = fx.start("real");
    const appId = approvedItem();
    fx.ready(appId, run.run_id);
    fx.applying(appId, run.run_id);
    expect(approval(appId)).toEqual(NONE);
    fx.start("real", { now: minutes(10), force: true });
    await resolveUncertainSubmit(fx.db, P, appId, "queued", { now: minutes(11) });
    expect(fx.app(appId).status).toBe("queued");
    expect(approval(appId)).toEqual(NONE);
  });

  it("a skipped item the owner revives is not approved", async () => {
    const appId = approvedItem();
    fx.applyEvent(appId, { actor: "agent", kind: "skip", reason: "JOB_CLOSED" });
    await setStatus(fx.db, P, appId, "queued", { now: minutes(11) });
    expect(fx.app(appId).status).toBe("queued");
    expect(approval(appId)).toEqual(NONE);
  });

  it("a dry run keeps it: the owner approved the submit, which has not happened yet", () => {
    const dry = fx.start("dry");
    const appId = approvedItem();
    fx.ready(appId, dry.run_id);
    markDryDone(fx.db, P, { appId, runId: dry.run_id, now: minutes(5) });
    const real = fx.start("real", { now: minutes(10), force: true });
    expect(real.approved_queue.map((a) => a.application_id)).toEqual([appId]);
  });
});

describe("what was in the queue once is sent only with a new approval", () => {
  const code = (c: string) => expect.objectContaining({ code: c });
  const resolveAll = () => {
    for (const item of listBlockedItems(fx.db, P)) fx.resolve(item.id, "retry");
  };

  /** Nothing the agent can do sends it; one approval does. */
  function expectNeedsApproval(appId: number) {
    expect(fx.app(appId)).toMatchObject({ status: "queued", queueApprovedBy: null });
    const next = fx.start("real", { now: minutes(40), force: true });
    expect([...next.resume, ...next.approved_queue]).toEqual([]);
    expect(() => prepareApp(fx.db, P, fx.data(), { appId, runId: next.run_id, now: minutes(41) })).toThrow(code("QUEUE_NOT_APPROVED"));
    expect(() => fx.applying(appId, next.run_id, { now: minutes(42) })).toThrow(code("QUEUE_NOT_APPROVED"));
    approveQueued(fx.db, P, appId, { now: minutes(43) });
    expect(fx.applying(appId, next.run_id, { now: minutes(44) })).toMatchObject({ status: "applying" });
  }

  it("a refused second press does not erase the first one, which is still uncertain", async () => {
    const { run, appId } = fx.pressed();
    fx.stop(appId, "OTHER_STOP");
    await resolveUncertainSubmit(fx.db, P, appId, "queued", { now: minutes(9) });
    approveQueued(fx.db, P, appId, { now: minutes(10) });
    fx.applying(appId, run.run_id, { now: minutes(15) });
    expect(fx.stop(appId, "QUESTION_NOT_IN_BANK", "Shift work?", { now: minutes(16), submitRejected: true })).toMatchObject({ status: "blocked" });
    resolveAll();
    expectNeedsApproval(appId);
  });

  it("an auto job that went to the queue for a CAPTCHA and then stopped on a question", () => {
    const run = fx.start("real");
    const appId = fx.posting();
    fx.ready(appId, run.run_id);
    expect(fx.stop(appId, "CAPTCHA")).toMatchObject({ status: "queued" });
    approveQueued(fx.db, P, appId, { now: minutes(8) });
    expect(fx.stop(appId, "QUESTION_NOT_IN_BANK", "Shift work?", { now: minutes(9) })).toMatchObject({ status: "blocked" });
    resolveAll();
    expectNeedsApproval(appId);
  });

  it("a press the site refused on a queue item", () => {
    const run = fx.start("real");
    const appId = fx.posting();
    fx.ready(appId, run.run_id);
    fx.stop(appId, "CAPTCHA");
    approveQueued(fx.db, P, appId, { now: minutes(8) });
    fx.applying(appId, run.run_id, { now: minutes(9) });
    fx.stop(appId, "QUESTION_NOT_IN_BANK", "Shift work?", { now: minutes(10), submitRejected: true });
    resolveAll();
    expectNeedsApproval(appId);
  });
});
