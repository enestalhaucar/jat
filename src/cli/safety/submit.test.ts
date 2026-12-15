import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prepareApp } from "@/cli/commands/app";
import { type CliFixture, cliFixture, minutes, P } from "@/cli/testing";
import { applyTransition } from "@/io/applications/transitions";
import { resolveUncertainSubmit } from "@/io/dashboard/application-actions";
import { loadApplicationDetail } from "@/io/dashboard/applications";
import { approveQueued } from "@/io/dashboard/queue-actions";
import { listBlockedItems, listStatusEvents, recordStatusChange } from "@/io/db/repo";

/** A pressed submit is never retried by the agent (RULES §8). */

const code = (c: string) => expect.objectContaining({ code: c });
const SLOW = 120_000;

let fx: CliFixture;
beforeEach(() => {
  fx = cliFixture();
  fx.preflight();
});
afterEach(() => fx.cleanup());

const prepare = (appId: number, runId: number, now = minutes(1)) => prepareApp(fx.db, P, fx.data(), { appId, runId, now });

describe("a pressed submit is never retried by the agent", () => {
  it.each(["OTHER_STOP", "QUESTION_NOT_IN_BANK", "LOGIN_REQUIRED", "ACCOUNT_REQUIRED", "CAPTCHA", "ASSESSMENT", "SALARY_CURRENCY"] as const)(
    "%s after the click is an uncertain submit: no retry, no resume, no second applying",
    (reason) => {
      const { appId } = fx.pressed();
      const added = fx.stop(appId, reason, "E-posta doğrulama kodu istendi");
      expect(added).toMatchObject({ status: "blocked", status_reason: "UNCERTAIN_SUBMIT" });
      for (const to of ["retry", "queued", "skipped"] as const) {
        expect(() => fx.resolve(added.item_id!, to)).toThrow(code("USER_DECISION_REQUIRED"));
      }
      expect(fx.stop(appId, reason, "E-posta doğrulama kodu istendi")).toMatchObject({ already: true, status: "blocked" });

      const next = fx.start("real", { now: minutes(30), force: true });
      expect([...next.resume, ...next.approved_queue]).toEqual([]);
      expect(() => prepare(appId, next.run_id, minutes(31))).toThrow(code("ILLEGAL_TRANSITION"));
      expect(() => fx.applying(appId, next.run_id, { now: minutes(32) })).toThrow(code("ILLEGAL_TRANSITION"));
    },
  );

  it("a code request is AWAITING_CODE: the owner or the receipt mail settles it", async () => {
    const { appId } = fx.pressed();
    const added = fx.stop(appId, "AWAITING_CODE", "E-postaya gelen kod isteniyor");
    expect(added).toMatchObject({ status: "blocked", status_reason: "AWAITING_CODE" });
    for (const to of ["retry", "queued", "skipped"] as const) {
      expect(() => fx.resolve(added.item_id!, to)).toThrow(code("USER_DECISION_REQUIRED"));
    }
    expect(() => fx.applyEvent(appId, { actor: "agent", kind: "skip", reason: "JOB_CLOSED" })).toThrow("USER_DECISION_REQUIRED");
    expect(loadApplicationDetail(fx.db, P, appId)).toMatchObject({ uncertainSubmit: true });
    applyTransition(fx.db, P, appId, { actor: "mail", kind: "mail", mailClass: "received" }, { now: minutes(20) });
    expect(fx.app(appId).status).toBe("applied");
  });

  it("the owner can settle AWAITING_CODE on the dashboard", async () => {
    const { appId } = fx.pressed();
    fx.stop(appId, "AWAITING_CODE", "Kod isteniyor");
    expect(await resolveUncertainSubmit(fx.db, P, appId, "applied", { now: minutes(9) })).toMatchObject({ ok: true });
    expect(fx.app(appId).status).toBe("applied");
    expect(listBlockedItems(fx.db, P)).toEqual([]);
  });

  it("a form that visibly rejected the submission is recorded and follows the normal table", () => {
    const { run, appId, p } = fx.pressed();
    const added = fx.stop(appId, "QUESTION_NOT_IN_BANK", "Shift work?", { submitRejected: true });
    expect(added).toMatchObject({ status: "blocked", status_reason: "QUESTION_NOT_IN_BANK" });
    expect(fx.stop(appId, "QUESTION_NOT_IN_BANK", "Weekend work?", { submitRejected: true })).toMatchObject({ already: false });
    expect(listStatusEvents(fx.db, P, appId).at(-1)).toMatchObject({ toStatus: "blocked", submitRejected: true });
    for (const item of listBlockedItems(fx.db, P)) fx.resolve(item.id, "retry");
    expect(fx.app(appId).status).toBe("scored");
    fx.applying(appId, run.run_id, { now: minutes(12) });
    expect(fx.submitted(appId, p, { now: minutes(13) })).toMatchObject({ status: "applied" });
  });

  it("the flag counts only between the click and the stop", () => {
    const run = fx.start("real");
    const untouched = fx.posting();
    expect(() => fx.stop(untouched, "QUESTION_NOT_IN_BANK", "A?", { submitRejected: true })).toThrow(code("NOT_APPLYING"));
    expect(fx.app(untouched).status).toBe("scored");
    expect(() => fx.stop(untouched, "APPLICATION_FEE", "50 TL", { submitRejected: true })).toThrow(code("INVALID_VALUE"));

    const appId = fx.posting();
    fx.ready(appId, run.run_id);
    fx.applying(appId, run.run_id);
    expect(() => fx.stop(appId, "AWAITING_CODE", "Kod", { submitRejected: true })).toThrow(code("INVALID_VALUE"));
    fx.stop(appId, "OTHER_STOP");
    // too late: the owner decides now
    expect(() => fx.stop(appId, "OTHER_STOP", "y", { submitRejected: true })).toThrow(code("USER_DECISION_REQUIRED"));
    expect(fx.app(appId)).toMatchObject({ status: "blocked", statusReason: "UNCERTAIN_SUBMIT" });
  });

  it("after the owner queued it again, an agent retry leads back to the queue, never to automatic work", async () => {
    const { appId } = fx.pressed();
    fx.stop(appId, "OTHER_STOP");
    await resolveUncertainSubmit(fx.db, P, appId, "queued", { now: minutes(9) });
    approveQueued(fx.db, P, appId, { now: minutes(10) });
    const item = fx.stop(appId, "LOGIN_REQUIRED", "Giriş", { now: minutes(11) }).item_id!;
    expect(fx.resolve(item, "retry")).toMatchObject({ status: "queued" });
    const next = fx.start("real", { now: minutes(30), force: true });
    expect([...next.resume, ...next.approved_queue]).toEqual([]);
  });

  it("a row blocked after the click by an older version is the owner's too, and not a dead end", async () => {
    const { appId } = fx.pressed();
    recordStatusChange(fx.db, { applicationId: appId, profile: P, from: "applying", to: "blocked", statusReason: "OTHER_STOP", by: "agent", now: minutes(6) });
    const item = fx.stop(appId, "OTHER_STOP").item_id!;
    expect(() => fx.resolve(item, "retry")).toThrow(code("USER_DECISION_REQUIRED"));
    expect(loadApplicationDetail(fx.db, P, appId)).toMatchObject({ uncertainSubmit: true });
    expect(await resolveUncertainSubmit(fx.db, P, appId, "queued", { now: minutes(9) })).toMatchObject({ ok: true });
  });

  it("through the CLI", () => {
    const { appId } = fx.pressed();
    const add = (...args: string[]) => fx.jat("blocked", "add", P, "--app", String(appId), "--text", "Zorunlu alan boş", ...args);
    expect(add("--reason", "QUESTION_NOT_IN_BANK", "--submit-rejected")).toMatchObject({
      status: 0,
      json: { status: "blocked", status_reason: "QUESTION_NOT_IN_BANK" },
    });
    expect(fx.jat("app", "show", P, "--app", String(appId)).json.history).toEqual(
      expect.arrayContaining([expect.objectContaining({ to: "blocked", submit_rejected: true })]),
    );
  }, SLOW);
});
