import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { markDryDone } from "@/cli/commands/app";
import { type CliFixture, cliFixture, minutes, NOW, P } from "@/cli/testing";
import { resolveUncertainSubmit, setStatus } from "@/io/dashboard/application-actions";
import { approveQueued } from "@/io/dashboard/queue-actions";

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
