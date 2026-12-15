import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { markDryDone, markSubmitted } from "@/cli/commands/app";
import { type CliFixture, cliFixture, minutes, P } from "@/cli/testing";
import { applyTransition } from "@/io/applications/transitions";

/** Evidence is kept when the receipt mail was faster (RULES §13). */

let fx: CliFixture;
beforeEach(() => {
  fx = cliFixture();
  fx.preflight();
});
afterEach(() => fx.cleanup());

describe("evidence is kept when the receipt mail was faster", () => {
  it("app submitted fills in what is missing, once", () => {
    const { appId, p } = fx.pressed();
    applyTransition(fx.db, P, appId, { actor: "mail", kind: "mail", mailClass: "received" }, { now: minutes(6) });
    expect(fx.app(appId)).toMatchObject({ status: "applied", evidencePath: null, answers: null });
    expect(fx.submitted(appId, p, { now: minutes(7) })).toMatchObject({ already: true, stored: ["evidence", "answers"] });
    const app = fx.app(appId);
    expect(app).toMatchObject({ status: "applied", answers: { "Notice period": "1 ay" }, evidencePath: path.join(app.folder!, "confirmation.png") });
    expect(app.submittedAt).toBe(minutes(5).toISOString()); // when the button was pressed
    expect(existsSync(path.join(p.folder, "answers.json"))).toBe(true);
    expect(fx.submitted(appId, p, { now: minutes(9) })).toMatchObject({ already: true, stored: [] });
    expect(fx.app(appId)).toEqual(app);
  });

  it("the screenshot of a dry run is not the proof of the real submit", () => {
    const dry = fx.start("dry");
    const appId = fx.posting();
    const p = fx.ready(appId, dry.run_id);
    const filled = path.join(p.folder, "dry.png");
    writeFileSync(filled, "png");
    markDryDone(fx.db, P, { appId, runId: dry.run_id, evidence: filled, now: minutes(3) });
    const run = fx.start("real", { now: minutes(4), force: true });
    fx.applying(appId, run.run_id);
    expect(fx.app(appId).evidencePath).toBeNull();
    fx.submitted(appId, p);
    expect(path.basename(fx.app(appId).evidencePath!)).toBe("confirmation.png");
  });

  it("an application the owner sent themselves has nothing to fill in", () => {
    const appId = fx.posting();
    fx.applyEvent(appId, { actor: "user", kind: "user_set", status: "applied" });
    const r = markSubmitted(fx.db, P, { appId, evidence: "/nowhere.png", answersFile: "/nowhere.json", now: minutes(12) });
    expect(r).toMatchObject({ already: true, stored: [] });
  });
});
