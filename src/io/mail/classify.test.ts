import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type ApplicationStatus, type MailClass, STOP_REASONS } from "@/core/status-values";
import {
  getApplication,
  getEmail,
  insertBlockedItem,
  listBlockedItems,
  listEmails,
  listStatusEvents,
  recordStatusChange,
} from "@/io/db/repo";
import { type TempDb, openTempDb } from "@/io/db/repo/test-db";
import { setStatus } from "@/io/dashboard/application-actions";
import { classifyMail, linkMail, pendingMails, undoMailBlacklist } from "@/io/mail/classify";
import { seedApplication, seedEmail } from "@/io/mail/testing";
import { loadProfileOrThrow } from "@/io/profile/load";
import { changeBlacklist } from "@/io/profile/settings-form";
import { type TempProfiles, useTempProfiles } from "@/io/profile/testing";

const P = "example";
const NOW = new Date("2026-12-14T08:30:00.000Z");

let tmp: TempProfiles;
let t: TempDb;
beforeEach(() => {
  t = openTempDb();
  tmp = useTempProfiles([P]);
});
afterEach(() => {
  tmp.cleanup();
  t.cleanup();
});

const opts = () => ({ db: t.db, now: NOW });
const classify = (emailId: number, mailClass: MailClass, applicationId: number | null, confidence: "high" | "low" = "high") =>
  classifyMail(P, { emailId, mailClass, applicationId, confidence }, opts());
const status = (id: number) => getApplication(t.db, P, id)!.status;
const blacklist = () => loadProfileOrThrow(P).blacklist;
const acme = (s: Parameters<typeof seedApplication>[2]["status"] = "applied", reason: string | null = null) =>
  seedApplication(t.db, P, { company: "Acme", title: "Backend Engineer", status: s, statusReason: reason });

/** Submit was pressed at `PRESSED`, then the row ended up in `to`. */
const PRESSED = new Date("2026-12-09T10:00:00.000Z");
function attempted(to: ApplicationStatus, reason: string | null = null) {
  const seeded = acme("scored");
  const step = { applicationId: seeded.app.id, profile: P, by: "agent" as const, now: PRESSED };
  recordStatusChange(t.db, { ...step, from: "scored", to: "applying" });
  recordStatusChange(t.db, { ...step, from: "applying", to, statusReason: reason });
  return seeded;
}

describe("classifyMail", () => {
  it("rejected: the application is rejected and only that job is blacklisted", async () => {
    const { app, job } = acme();
    const companies = blacklist().companies;
    const email = seedEmail(t.db, P);
    expect(await classify(email.id, "rejected", app.id)).toEqual({
      email_id: email.id,
      class: "rejected",
      application_id: app.id,
      status_before: "applied",
      status_after: "rejected",
      blacklisted: true,
    });
    expect(status(app.id)).toBe("rejected");
    expect(blacklist().jobs).toContainEqual({ url: job.url, reason: "red" });
    expect(blacklist().companies).toEqual(companies);
    expect(listStatusEvents(t.db, P, app.id).at(-1)).toMatchObject({ by: "mail", emailId: email.id, toStatus: "rejected" });
  });

  it("the same mail twice is a no-op", async () => {
    const { app } = acme("interview");
    const email = seedEmail(t.db, P);
    await classify(email.id, "received", app.id);
    const before = [getApplication(t.db, P, app.id), getEmail(t.db, P, email.id), listStatusEvents(t.db, P, app.id)];
    const file = path.join(tmp.dir(), "blacklist.yaml");
    const yaml = readFileSync(file, "utf8");
    expect(await classify(email.id, "received", app.id)).toEqual({
      email_id: email.id,
      class: "received",
      application_id: app.id,
      status_before: "interview",
      status_after: "interview",
      already_done: true,
    });
    expect([getApplication(t.db, P, app.id), getEmail(t.db, P, email.id), listStatusEvents(t.db, P, app.id)]).toEqual(before);
    expect(readFileSync(file, "utf8")).toBe(yaml);
  });

  it("a different answer for a classified mail is refused", async () => {
    const { app } = acme();
    const email = seedEmail(t.db, P);
    await classify(email.id, "received", app.id, "low");
    await expect(classify(email.id, "rejected", app.id)).rejects.toMatchObject({ code: "ALREADY_CLASSIFIED" });
    await expect(classify(email.id, "received", app.id)).rejects.toMatchObject({ code: "ALREADY_CLASSIFIED" });
    expect(status(app.id)).toBe("applied");
  });

  it("a late 'received' during interview becomes a note", async () => {
    const { app } = acme("interview");
    const email = seedEmail(t.db, P, { subject: "We got it" });
    expect(await classify(email.id, "received", app.id)).toMatchObject({
      status_before: "interview",
      status_after: "interview",
      note: "MAIL_BACKWARD_IGNORED",
    });
    expect(getApplication(t.db, P, app.id)!.notes).toMatchObject([{ by: "mail", text: "MAIL_BACKWARD_IGNORED" }]);
  });

  it.each([
    ["interview", "interview"],
    ["assessment", "interview"],
    ["offer", "offer"],
    ["received", "applied"],
    ["verification", "silent"],
    ["other", "silent"],
  ] as const)("%s: silent → %s", async (mailClass, after) => {
    const { app } = acme("silent");
    const email = seedEmail(t.db, P);
    expect(await classify(email.id, mailClass, app.id)).toMatchObject({ application_id: app.id, status_after: after });
    expect(status(app.id)).toBe(after);
  });

  it("verification never moves anything and is marked for the owner", async () => {
    const { app } = acme("blocked", "UNCERTAIN_SUBMIT");
    const email = seedEmail(t.db, P);
    const r = await classify(email.id, "verification", app.id);
    expect(r).toMatchObject({ status_before: "blocked", status_after: "blocked" });
    expect(getEmail(t.db, P, email.id)).toMatchObject({ class: "verification", note: expect.stringContaining("profil sahibi") });
  });

  it("low confidence, or no application: stored as unmatched, nothing moves", async () => {
    const { app } = acme();
    const unsure = seedEmail(t.db, P);
    const unknown = seedEmail(t.db, P);
    expect(await classify(unsure.id, "rejected", app.id, "low")).toEqual({
      email_id: unsure.id,
      class: "rejected",
      application_id: null,
      status_before: null,
      status_after: null,
    });
    await classify(unknown.id, "interview", null);
    expect(status(app.id)).toBe("applied");
    expect(blacklist().jobs.map((j) => j.reason)).not.toContain("red");
    expect(listEmails(t.db, P, { unmatched: true }).map((m) => m.id).sort()).toEqual([unsure.id, unknown.id].sort());
    expect(getEmail(t.db, P, unsure.id)!.note).toContain(`#${app.id}`);
  });

  it("'received' settles an interrupted submit: applied, submit time, open item closed", async () => {
    const { app } = acme("scored");
    const pressed = new Date("2026-12-09T10:00:00.000Z");
    recordStatusChange(t.db, { applicationId: app.id, profile: P, from: "scored", to: "applying", by: "agent", now: pressed });
    recordStatusChange(t.db, { applicationId: app.id, profile: P, from: "applying", to: "blocked", statusReason: "UNCERTAIN_SUBMIT", by: "system" });
    insertBlockedItem(t.db, { profile: P, type: "other", applicationId: app.id, text: "belirsiz" });
    const email = seedEmail(t.db, P);
    expect(await classify(email.id, "received", app.id)).toMatchObject({ status_after: "applied", note: "RECEIPT_CONFIRMED" });
    expect(getApplication(t.db, P, app.id)).toMatchObject({ status: "applied", statusReason: null, submittedAt: pressed.toISOString() });
    expect(listBlockedItems(t.db, P)).toEqual([]);
    expect(listBlockedItems(t.db, P, { state: "resolved" })).toMatchObject([{ resolution: "applied" }]);
  });

  it("a mail that points at nothing cannot reject an application, however sure the agent is", async () => {
    const { app } = acme();
    const email = seedEmail(t.db, P, { from: "hr@unrelated.test", domain: "unrelated.test", subject: "Update", text: "We will not move forward." });
    expect(pendingMails(P, 20, opts())[0]!.candidates).toEqual([]);
    const refused = {
      email_id: email.id,
      class: "rejected",
      application_id: null,
      status_before: null,
      status_after: null,
      match_refused: "NOT_CANDIDATE",
    };
    expect(await classify(email.id, "rejected", app.id)).toEqual(refused);
    expect(status(app.id)).toBe("applied");
    expect(blacklist().jobs.map((j) => j.reason)).not.toContain("red");
    expect(listStatusEvents(t.db, P, app.id)).toHaveLength(1);
    expect(listEmails(t.db, P, { unmatched: true })).toMatchObject([{ id: email.id, confidence: 0.4, note: expect.stringContaining(`#${app.id}`) }]);
    // repeating is a no-op; the owner can still force it
    expect(await classify(email.id, "rejected", app.id)).toEqual({ ...refused, already_done: true });
    expect(await linkMail(P, { emailId: email.id, applicationId: app.id }, opts())).toMatchObject({ status_after: "rejected", blacklisted: true });
  });

  it.each([
    ["AMBIGUOUS", new Date("2026-12-10T09:00:00.000Z"), true],
    ["OLDER_THAN_APPLICATION", new Date("2026-11-20T09:00:00.000Z"), false],
  ] as const)("%s: nothing moves", async (code, at, second) => {
    const { app } = acme();
    if (second) seedApplication(t.db, P, { company: "Acme", title: "Data Analyst", status: "applied" });
    const email = seedEmail(t.db, P, { subject: "Acme: your application", at });
    expect(await classify(email.id, "rejected", app.id)).toMatchObject({ application_id: null, match_refused: code });
    expect(status(app.id)).toBe("applied");
  });

  // RULES §8, §11: once submit was pressed, a receipt proves the application went out, whatever stopped it after.
  it.each([
    ...STOP_REASONS.map((reason) => ["blocked", reason] as const),
    ["blocked", "AWAITING_CODE"],
    ["queued", "CAPTCHA"],
    ["queued", null],
    ["scored", null],
    ["dry", null],
  ] as const)("a receipt settles a submit that was pressed and is now %s (%s)", async (to, reason) => {
    const { app } = attempted(to, reason);
    insertBlockedItem(t.db, { profile: P, type: "other", applicationId: app.id, text: "kod istendi" });
    const email = seedEmail(t.db, P, { subject: "Başvurunuz alındı" });
    expect(pendingMails(P, 20, opts())[0]!.candidates.map((c) => c.application_id)).toEqual([app.id]);
    expect(await classify(email.id, "received", app.id)).toEqual({
      email_id: email.id,
      class: "received",
      application_id: app.id,
      status_before: to,
      status_after: "applied",
      note: "RECEIPT_CONFIRMED",
    });
    expect(getApplication(t.db, P, app.id)).toMatchObject({ status: "applied", statusReason: null, submittedAt: PRESSED.toISOString() });
    expect(listStatusEvents(t.db, P, app.id).at(-1)).toMatchObject({ fromStatus: to, toStatus: "applied", by: "mail", emailId: email.id });
    expect(listBlockedItems(t.db, P)).toEqual([]);
  });

  it("a code mail does not settle a pressed submit", async () => {
    const { app } = attempted("blocked", "AWAITING_CODE");
    const email = seedEmail(t.db, P);
    expect(await classify(email.id, "verification", app.id)).toMatchObject({ application_id: app.id, status_after: "blocked" });
    expect(getApplication(t.db, P, app.id)!.statusReason).toBe("AWAITING_CODE");
  });

  it("a submit the owner skipped is matched, but stays the owner's decision", async () => {
    const { app } = attempted("skipped", "USER_SKIPPED");
    const email = seedEmail(t.db, P);
    expect(await classify(email.id, "received", app.id)).toMatchObject({
      application_id: app.id,
      status_after: "skipped",
      note: "MAIL_UNEXPECTED_IGNORED",
    });
  });

  it("if the blacklist cannot be written, nothing is written and the call can be repeated", async () => {
    const { app } = acme();
    const email = seedEmail(t.db, P);
    const file = path.join(tmp.dir(), "blacklist.yaml");
    const good = readFileSync(file, "utf8");
    writeFileSync(file, "jobs: [unclosed\n");
    await expect(classify(email.id, "rejected", app.id)).rejects.toMatchObject({ code: "YAML_PARSE_ERROR" });
    expect(status(app.id)).toBe("applied");
    expect(getEmail(t.db, P, email.id)!.processedAt).toBeNull();
    writeFileSync(file, good);
    expect(await classify(email.id, "rejected", app.id)).toMatchObject({ status_after: "rejected", blacklisted: true });
  });

  it("unknown mail or application", async () => {
    const email = seedEmail(t.db, P);
    await expect(classify(999, "other", null)).rejects.toMatchObject({ code: "EMAIL_NOT_FOUND" });
    await expect(classify(email.id, "received", 999)).rejects.toMatchObject({ code: "APPLICATION_NOT_FOUND" });
    await expect(classify(email.id, "received", 999, "low")).rejects.toMatchObject({ code: "APPLICATION_NOT_FOUND" });
    expect(getEmail(t.db, P, email.id)!.processedAt).toBeNull();
  });
});

describe("linkMail", () => {
  it("applies the stored class once", async () => {
    const { app, job } = acme();
    const email = seedEmail(t.db, P);
    await classify(email.id, "rejected", null, "low");
    const link = () => linkMail(P, { emailId: email.id, applicationId: app.id }, opts());
    expect(await link()).toMatchObject({ application_id: app.id, status_before: "applied", status_after: "rejected", blacklisted: true });
    expect(blacklist().jobs).toContainEqual({ url: job.url, reason: "red" });
    const events = listStatusEvents(t.db, P, app.id).length;
    expect(await link()).toMatchObject({ status_after: "rejected", already_done: true });
    expect(listStatusEvents(t.db, P, app.id)).toHaveLength(events);
  });

  it("needs a class first", async () => {
    const { app } = acme();
    const email = seedEmail(t.db, P);
    await expect(linkMail(P, { emailId: email.id, applicationId: app.id }, opts())).rejects.toMatchObject({ code: "MAIL_NOT_CLASSIFIED" });
  });
});

describe("correcting a wrong match", () => {
  const link = (emailId: number, applicationId: number) => linkMail(P, { emailId, applicationId }, opts());
  async function wronglyRejected() {
    const first = acme();
    const second = seedApplication(t.db, P, { company: "Globex", title: "Java Developer", status: "applied" });
    const email = seedEmail(t.db, P);
    await classify(email.id, "rejected", first.app.id);
    return { first, second, email };
  }

  it("linking to another application leaves a note on the first one and applies the class to the second", async () => {
    const { first, second, email } = await wronglyRejected();
    expect(await link(email.id, second.app.id)).toMatchObject({ application_id: second.app.id, status_after: "rejected" });
    const notes = getApplication(t.db, P, first.app.id)!.notes;
    expect(notes).toMatchObject([{ by: "user", text: expect.stringContaining(`#${second.app.id}`) }]);
    expect(notes[0]!.text).toContain("red");
    expect(status(first.app.id)).toBe("rejected"); // the owner decides on the application page
    await link(email.id, second.app.id);
    expect(getApplication(t.db, P, first.app.id)!.notes).toHaveLength(1);
  });

  it("the owner takes the rejection back: the job leaves the blacklist", async () => {
    const { first } = await wronglyRejected();
    expect(await undoMailBlacklist(P, first.app.id, opts())).toBe(false); // still rejected
    expect(await setStatus(t.db, P, first.app.id, "applied", { now: NOW })).toMatchObject({ ok: true });
    expect(await undoMailBlacklist(P, first.app.id, opts())).toBe(true);
    expect(blacklist().jobs.map((j) => j.url)).not.toContain(first.job.url);
    expect(await undoMailBlacklist(P, first.app.id, opts())).toBe(false);
  });

  it("an entry the owner made stays", async () => {
    const manual = acme();
    await changeBlacklist(P, "add", "job", manual.job.url, "istemiyorum");
    await classify(seedEmail(t.db, P).id, "rejected", manual.app.id);
    await setStatus(t.db, P, manual.app.id, "applied", { now: NOW });
    expect(await undoMailBlacklist(P, manual.app.id, opts())).toBe(false);
    expect(blacklist().jobs).toContainEqual({ url: manual.job.url, reason: "istemiyorum" });

    const byOwner = seedApplication(t.db, P, { company: "Globex", title: "Java Developer", status: "applied" });
    await setStatus(t.db, P, byOwner.app.id, "rejected", { now: NOW });
    await setStatus(t.db, P, byOwner.app.id, "applied", { now: NOW });
    expect(await undoMailBlacklist(P, byOwner.app.id, opts())).toBe(false);
    expect(blacklist().jobs).toContainEqual({ url: byOwner.job.url, reason: "red" });
  });
});

describe("pendingMails", () => {
  it("lists unclassified mail with a snippet and candidates, never the body", async () => {
    const { app } = acme();
    acme("skipped");
    acme("rejected");
    const uncertain = seedApplication(t.db, P, { company: "Globex", title: "Java Developer", status: "blocked", statusReason: "UNCERTAIN_SUBMIT" });
    const first = seedEmail(t.db, P, { subject: "Acme: Backend Engineer", text: `Hello https://x.test/1 ${"word ".repeat(500)}` });
    const second = seedEmail(t.db, P, { from: "a@globex.com", domain: "globex.com", subject: "Hi" });
    const done = seedEmail(t.db, P);
    await classify(done.id, "other", null);

    const list = pendingMails(P, 20, opts());
    expect(list.map((m) => m.email_id)).toEqual([first.id, second.id]);
    expect(list[0]!.snippet.length).toBeLessThanOrEqual(400);
    expect(list[0]!.snippet).toContain("[link]");
    expect(list[0]!.candidates).toEqual([
      { application_id: app.id, company: "Acme", title: "Backend Engineer", score: 100, why: ["sender_domain", "company_in_subject", "title_in_subject"] },
    ]);
    expect(list[1]!.candidates.map((c) => c.application_id)).toEqual([uncertain.app.id]);
    expect(Object.keys(list[0]!).sort()).toEqual(["candidates", "email_id", "from", "received_at", "snippet", "subject"]);
    expect(pendingMails(P, 1, opts())).toHaveLength(1);
  });
});
