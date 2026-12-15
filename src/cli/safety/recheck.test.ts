import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prepareApp } from "@/cli/commands/app";
import { type CliFixture, cliFixture, minutes, NOW, P } from "@/cli/testing";
import { approveQueued } from "@/io/dashboard/queue-actions";
import { latestEvaluation } from "@/io/db/repo";

/** An old automatic decision follows the current settings (RULES §3, §8). */

const code = (c: string) => expect.objectContaining({ code: c });

let fx: CliFixture;
beforeEach(() => {
  fx = cliFixture();
  fx.preflight();
});
afterEach(() => fx.cleanup());

const prepare = (appId: number, runId: number, now = minutes(1)) => prepareApp(fx.db, P, fx.data(), { appId, runId, now });

describe("an old automatic decision follows the current settings", () => {
  it("run start moves work that is no longer automatic out of the resume list", async () => {
    const queued = fx.posting({ score: 75 });
    const dropped = fx.posting({ extracted: { required_years_min: 4, required_years_max: 6 } });
    const kept = fx.posting({ score: 95 });
    await fx.setProfile({ path: "thresholds.auto_apply", value: "90" });
    await fx.setProfile({ path: "experience.stretch_up", value: "0" });
    const run = fx.start("real");
    expect(run.resume.map((a) => a.application_id)).toEqual([kept]);
    expect(run.rechecked).toEqual([
      expect.objectContaining({ application_id: dropped, status: "skipped", codes: ["SENIORITY_ABOVE_RANGE"] }),
      expect.objectContaining({ application_id: queued, status: "queued", codes: ["SCORE_REVIEW"] }),
    ]);
    expect(fx.app(queued)).toMatchObject({ status: "queued", queueApprovedBy: null });
    expect(fx.app(dropped)).toMatchObject({ status: "skipped", statusReason: "SCORE_SKIP" });
    expect(latestEvaluation(fx.db, P, fx.app(queued).jobId)).toMatchObject({ decision: "queue", reasonCodes: ["SCORE_REVIEW"], score: 75 });
  });

  it("app prepare decides again too", async () => {
    const run = fx.start("real");
    const appId = fx.posting({ score: 75 });
    await fx.setProfile({ path: "thresholds.auto_apply", value: "90" });
    expect(prepare(appId, run.run_id)).toMatchObject({ skipped: true, status: "queued", code: "CRITERIA_CHANGED", codes: ["SCORE_REVIEW"] });
    expect(() => fx.applying(appId, run.run_id)).toThrow(code("QUEUE_NOT_APPROVED"));
  });

  it("what the owner approved stays approved", async () => {
    const appId = fx.posting({ score: 60 });
    approveQueued(fx.db, P, appId, { now: NOW });
    await fx.setProfile({ path: "thresholds.review", value: "65" });
    const run = fx.start("real");
    expect(run.approved_queue.map((a) => a.application_id)).toEqual([appId]);
    expect(prepare(appId, run.run_id)).toMatchObject({ skipped: false });
  });
});
