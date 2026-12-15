import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runStatus } from "@/cli/commands/run";
import { type CliFixture, cliFixture, minutes, P } from "@/cli/testing";

/** Today's count is the same everywhere (RULES §9). */

const SLOW = 120_000;

let fx: CliFixture;
beforeEach(() => {
  fx = cliFixture();
  fx.preflight();
});
afterEach(() => fx.cleanup());

describe("today's count is the same everywhere", () => {
  it("run start, run status and limits check report today_total by the local day", () => {
    // 23:30 and 00:30 in Istanbul are the same UTC day
    const late = new Date("2026-12-15T20:30:00Z");
    const early = new Date("2026-12-15T21:30:00Z");
    expect(runStatus(fx.db, P, fx.data(), late)).toMatchObject({ run: null, today_total: 0 });
    const run = fx.start("real", { now: minutes(-30, late) });
    const appId = fx.posting();
    fx.ready(appId, run.run_id);
    fx.applying(appId, run.run_id, { now: late }); // never confirmed, still an attempt
    expect(runStatus(fx.db, P, fx.data(), minutes(1, late))).toMatchObject({ today_total: 1 });
    expect(runStatus(fx.db, P, fx.data(), early)).toMatchObject({ today_total: 0 });
    expect(fx.start("real", { now: minutes(2, late), force: true })).toMatchObject({ today_total: 1 });
    expect(fx.start("real", { now: early, force: true })).toMatchObject({ today_total: 0 });
  });

  it("limits check prints it", () => {
    expect(fx.jat("limits", "check", P, "--site", "indeed").json).toMatchObject({ allowed: true, today_total: 0 });
  }, SLOW);
});
