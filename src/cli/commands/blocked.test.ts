import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addBlocked, listBlocked, resolveBlocked, resolveWithAnswer } from "@/cli/commands/blocked";
import { type CliFixture, cliFixture, minutes, P } from "@/cli/testing";
import { listBlockedItems, updateApplication } from "@/io/db/repo";

const SLOW = 60_000;
const code = (c: string) => expect.objectContaining({ code: c });

let fx: CliFixture;
beforeEach(() => {
  fx = cliFixture();
  fx.preflight();
});
afterEach(() => fx.cleanup());

const add = (appId: number, reason: Parameters<typeof addBlocked>[2]["reason"], text = "soru") => addBlocked(fx.db, P, { appId, reason, text });

describe("blocked add", () => {
  it("follows RULES §10: blocked, back to the queue, skipped or suspicious", () => {
    expect(add(fx.posting(), "QUESTION_NOT_IN_BANK")).toMatchObject({ status: "blocked", item_id: expect.any(Number) });
    expect(add(fx.posting(), "LOGIN_REQUIRED")).toMatchObject({ status: "blocked" });
    expect(add(fx.posting(), "CAPTCHA")).toMatchObject({ status: "queued" });
    expect(add(fx.posting(), "ASSESSMENT")).toMatchObject({ status: "queued" });
    expect(add(fx.posting(), "SALARY_CURRENCY", "GBP soruldu")).toMatchObject({ status: "queued" });
    const closed = fx.posting();
    expect(add(closed, "JOB_CLOSED", "İlan yayından kalkmış")).toMatchObject({ status: "skipped", item_id: null });
    expect(fx.app(closed).statusReason).toBe("JOB_CLOSED");
    const scam = fx.posting();
    expect(add(scam, "APPLICATION_FEE", "50 TL istiyor")).toMatchObject({ status: "suspicious", item_id: null });
    expect(fx.app(scam).notes).toMatchObject([{ text: "50 TL istiyor", by: "agent" }]);
    expect(listBlocked(fx.db, P, { open: true }).items.map((i) => i.type)).toEqual(["question", "login", "captcha", "assessment", "salary"]);
  });

  it("a second question on the same form is its own item; repeating one is a no-op", () => {
    const appId = fx.posting();
    const first = add(appId, "QUESTION_NOT_IN_BANK", "A?");
    expect(add(appId, "QUESTION_NOT_IN_BANK", "B?")).toMatchObject({ already: false, status_changed: false });
    expect(add(appId, "QUESTION_NOT_IN_BANK", "A?")).toMatchObject({ already: true, item_id: first.item_id });
    expect(listBlockedItems(fx.db, P)).toHaveLength(2);
  });

  it("validates the text and the link; a refused transition writes nothing", () => {
    const appId = fx.posting();
    expect(() => add(appId, "OTHER_STOP", " ")).toThrow(code("INVALID_VALUE"));
    expect(() => addBlocked(fx.db, P, { appId, reason: "OTHER_STOP", text: "x", url: "javascript:alert(1)" })).toThrow(code("INVALID_URL"));
    expect(() => add(fx.posting({ score: 60 }), "CAPTCHA")).toThrow(code("QUEUE_NOT_APPROVED"));
    expect(listBlockedItems(fx.db, P)).toEqual([]);
  });
});

describe("blocked resolve", () => {
  it("retries only after the last open question; the answers go to the bank", async () => {
    const appId = fx.posting();
    const a = add(appId, "QUESTION_NOT_IN_BANK", "Do you know event sourcing?").item_id!;
    const b = add(appId, "QUESTION_NOT_IN_BANK", "Shift work?").item_id!;
    expect(await resolveWithAnswer(fx.db, P, { itemId: a, to: "retry", answer: "Yes" })).toMatchObject({
      status: "blocked",
      status_changed: false,
      open_items: 1,
      answer_saved: "added",
    });
    expect(await resolveWithAnswer(fx.db, P, { itemId: b, to: "retry", answer: "No" })).toMatchObject({ status: "scored", status_changed: true, open_items: 0 });
    expect(await resolveWithAnswer(fx.db, P, { itemId: b, to: "retry", answer: "Maybe" })).toMatchObject({ already: true, answer_saved: null });
    expect(fx.data().answers.custom).toEqual([
      { question: "Do you know event sourcing?", answer: "Yes" },
      { question: "Shift work?", answer: "No" },
    ]);
    expect(fx.start("real").resume.map((r) => r.application_id)).toEqual([appId]);
  });

  it("a queue decision goes back to the queue, not to automatic work", () => {
    const appId = fx.posting({ score: 60 });
    updateApplication(fx.db, P, appId, { queueApproval: { at: minutes(0), by: "user" } });
    const item = add(appId, "LOGIN_REQUIRED").item_id!;
    expect(resolveBlocked(fx.db, P, { itemId: item, to: "retry" })).toMatchObject({ status: "queued" });
  });

  it("skipped ends every open item", () => {
    const appId = fx.posting();
    const item = add(appId, "QUESTION_NOT_IN_BANK", "A?").item_id!;
    add(appId, "QUESTION_NOT_IN_BANK", "B?");
    expect(resolveBlocked(fx.db, P, { itemId: item, to: "skipped" })).toMatchObject({ status: "skipped", open_items: 0 });
  });

  it("an uncertain submit is the owner's decision", async () => {
    const run = fx.start("real");
    const appId = fx.posting();
    const p = fx.prepare(appId, run.run_id);
    fx.stubBuild(p);
    fx.applying(appId, run.run_id);
    fx.start("real", { now: minutes(10), force: true });
    const [item] = listBlockedItems(fx.db, P);
    for (const to of ["retry", "queued", "skipped"] as const) {
      await expect(resolveWithAnswer(fx.db, P, { itemId: item!.id, to, answer: "x" })).rejects.toMatchObject({ code: "USER_DECISION_REQUIRED" });
    }
    expect(listBlockedItems(fx.db, P)).toHaveLength(1);
    expect(fx.data().answers.custom).toEqual([]);
    expect(fx.app(appId).status).toBe("blocked");
  });

  it("works through the CLI; `applied` is not an agent choice", () => {
    const appId = String(fx.posting());
    const added = fx.jat("blocked", "add", P, "--app", appId, "--reason", "QUESTION_NOT_IN_BANK", "--text", "Shift work?");
    expect(added).toMatchObject({ status: 0, json: { status: "blocked" } });
    const item = String(added.json.item_id);
    expect(fx.jat("blocked", "list", P, "--open").json).toMatchObject({ count: 1, items: [{ id: Number(item), text: "Shift work?" }] });
    expect(fx.jat("blocked", "resolve", P, "--item", item, "--to", "applied")).toMatchObject({ status: 2, json: { code: "USAGE" } });
    expect(fx.jat("blocked", "resolve", P, "--item", item, "--to", "retry", "--answer", "No")).toMatchObject({
      status: 0,
      json: { status: "scored", answer_saved: "added" },
    });
    expect(fx.jat("blocked", "resolve", P, "--item", "99", "--to", "retry")).toMatchObject({ status: 2, json: { code: "BLOCKED_ITEM_NOT_FOUND" } });
  }, SLOW);
});
