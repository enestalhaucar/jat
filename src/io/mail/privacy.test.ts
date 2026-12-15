import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { recordAppliedElsewhere } from "@/cli/commands/job";
import { applyTransition } from "@/io/applications/transitions";
import { classifyEmail, getMailSync, insertEmail, listEmails, recordStatusChange, updateApplication } from "@/io/db/repo";
import { type TempDb, openTempDb } from "@/io/db/repo/test-db";
import { matchableApplications } from "@/io/mail/applications";
import { pendingMails } from "@/io/mail/classify";
import { type SyncResult, syncMailbox } from "@/io/mail/imap";
import { type FakeImap, type FakeMail, fakeImap, seedApplication, seedEmail, writeEnv } from "@/io/mail/testing";
import { loadProfileOrThrow } from "@/io/profile/load";
import { type TempProfiles, useTempProfiles } from "@/io/profile/testing";

/** RULES §12: the mailbox may be personal. What is not about an application leaves no trace. */

const P = "example";
const NOW = new Date("2026-12-14T08:30:00.000Z");
const at = (day: string) => new Date(`2026-${day}T09:00:00.000Z`);

let tmp: TempProfiles;
let t: TempDb;
let mails: FakeMail[];
beforeEach(() => {
  t = openTempDb();
  tmp = useTempProfiles([P]);
  writeEnv(tmp.dir());
  mails = [];
});
afterEach(() => {
  tmp.cleanup();
  t.cleanup();
});

async function sync(opts: { since?: Date; uidValidity?: bigint } = {}): Promise<SyncResult & { imap: FakeImap }> {
  const imap = fakeImap({ uidValidity: opts.uidValidity ?? 7n, mails });
  const result = await syncMailbox(P, { db: t.db, now: NOW, createClient: imap.factory, ...(opts.since ? { since: opts.since } : {}) });
  return { ...result, imap };
}

const subjects = () => listEmails(t.db, P).map((m) => m.subject).sort();
const acme = (o: { status?: "applied" | "queued" | "applying"; day?: string } = {}) =>
  seedApplication(t.db, P, {
    company: "Acme",
    title: "Backend Engineer",
    status: o.status ?? "applied",
    applyUrl: "https://boards.greenhouse.io/acme/jobs/1",
    now: at(o.day ?? "12-01"),
  });

const PERSONAL: FakeMail[] = [
  { uid: 1, from: { name: "Zeynep Gizli", address: "zeynep@gmail.com" }, subject: "Doktor randevusu", plain: "Tahlil sonucum", messageId: "<zeynep-1@gmail.com>" },
  { uid: 2, from: { address: "ekstre@bankam.com.tr" }, subject: "Ekstreniz hazir", html: "<p>Borcunuz</p>", messageId: "<bank-2@bankam>" },
  { uid: 3, from: { name: "LinkedIn", address: "jobalerts-noreply@linkedin.com" }, subject: "Acme is hiring: Backend Engineer", plain: "Alert body" },
];
const SECRETS = ["Gizli", "zeynep", "Doktor", "Tahlil", "bankam", "Ekstreniz", "Borcunuz", "jobalerts", "is hiring", "Alert body"];

/** Everything SQLite wrote to disk, the write-ahead log included. */
function databaseBytes(): string {
  const dir = path.dirname(t.file);
  return readdirSync(dir).map((f) => readFileSync(path.join(dir, f)).toString("latin1")).join("\n");
}

describe("irrelevant mail", () => {
  it("its body is never requested and nothing about it reaches the database", async () => {
    acme();
    mails = [...PERSONAL, { uid: 4, subject: "Your application", plain: "Thanks." }];
    const { imap, ...result } = await sync();
    expect(result).toEqual({ new: 1, ignored: 3, last_synced_at: NOW.toISOString() });
    expect(imap.calls.filter((c) => /^(fetchAll|download)/.test(c))).toEqual([
      "fetchAll 1,2,3,4 uid,envelope,internalDate,size",
      "fetchAll 4 uid,bodyStructure",
      'download 4 1 {"uid":true,"maxBytes":524288}',
    ]);
    expect(subjects()).toEqual(["Your application"]);
    const bytes = databaseBytes();
    expect(bytes).toContain("Your application");
    for (const secret of SECRETS) expect(bytes, secret).not.toContain(secret);
    expect(JSON.stringify([result, pendingMails(P, 100, { db: t.db })])).not.toMatch(new RegExp(SECRETS.join("|"), "i"));
    expect(getMailSync(t.db, P)?.lastUid).toBe(4);
  });

  it("is not looked at again by the next sync", async () => {
    acme();
    mails = [...PERSONAL];
    await sync();
    const again = await sync();
    expect(again).toMatchObject({ new: 0, ignored: 0 });
    expect(again.imap.calls.filter((c) => c.startsWith("fetchAll"))).toEqual([]);
  });

  it("without any application not even the envelopes are read", async () => {
    seedApplication(t.db, P, { company: "Acme", title: "Backend Engineer", status: "queued" });
    mails = [...PERSONAL, { uid: 4 }];
    const { imap, ...result } = await sync();
    expect(result).toMatchObject({ new: 0, ignored: 0 });
    expect(imap.calls).toEqual(["connect", 'mailboxOpen INBOX {"readOnly":true}', "logout", "close"]);
    expect(listEmails(t.db, P)).toEqual([]);
    expect(getMailSync(t.db, P)?.lastUid).toBe(4);
  });
});

describe("an application that is recorded after its mail was passed", () => {
  it("the owner applied by hand and said so later: the receipt is found once", async () => {
    const { app } = acme({ status: "queued", day: "12-08" });
    seedApplication(t.db, P, { company: "Globex", title: "Dev", status: "applied" });
    mails = [...PERSONAL, { uid: 4, subject: "We received your application", date: at("12-09"), plain: "Thanks." }, { uid: 5, date: at("12-12"), from: { address: "x@shop.com" } }];
    expect(await sync()).toMatchObject({ new: 0, ignored: 5 });

    const { result } = applyTransition(t.db, P, app.id, { actor: "user", kind: "user_set", status: "applied" }, { now: at("12-13") });
    expect(result.ok).toBe(true);
    const found = await sync();
    expect(found).toMatchObject({ new: 1 });
    expect(subjects()).toEqual(["We received your application"]);
    expect(pendingMails(P, 10, { db: t.db })[0]!.candidates[0]).toMatchObject({ application_id: app.id });

    const quiet = await sync();
    expect(quiet).toMatchObject({ new: 0 });
    expect(quiet.imap.calls.filter((c) => c.startsWith("search"))).toEqual(['search {"uid":"6:*"} {"uid":true}']);
  });

  it("looks back 14 days before the owner's note, not further", async () => {
    const { app } = acme({ status: "queued", day: "12-13" });
    recordStatusChange(t.db, { applicationId: app.id, profile: P, from: "queued", to: "applied", by: "user", now: at("12-13") });
    mails = [{ uid: 1, subject: "Too old", date: at("11-28") }, { uid: 2, subject: "Welcome", date: at("11-30") }];
    expect(await sync()).toMatchObject({ new: 1, ignored: 1 });
    expect(subjects()).toEqual(["Welcome"]);
  });

  it("the site shows it as applied to: mail is found from that date, at most 60 days back", async () => {
    seedApplication(t.db, P, { company: "Globex", title: "Dev", status: "applied", now: at("12-13") });
    mails = [
      ...PERSONAL,
      { uid: 4, subject: "Before the application", date: at("11-19") },
      { uid: 5, subject: "Your application", date: at("11-21") },
      { uid: 6, from: { address: "hr@initech.com" }, subject: "Application older than 60 days", date: at("09-01") },
    ];
    expect(await sync()).toMatchObject({ new: 0 });

    const record = (n: number, company: string, applied_at: string | null) =>
      recordAppliedElsewhere(t.db, P, loadProfileOrThrow(P), { site: "linkedin", url: `https://www.linkedin.com/jobs/view/${n}/`, company, title: "Backend Engineer", applied_at }, NOW);
    record(1, "Acme", "2026-11-20");
    record(2, "Initech", "2026-08-20");
    const found = await sync();
    expect(found).toMatchObject({ new: 1 });
    expect(subjects()).toEqual(["Your application"]);
    expect(found.imap.calls.find((c) => c.includes("since"))).toContain("2026-10-15");
    for (const secret of SECRETS) expect(databaseBytes(), secret).not.toContain(secret);
  });

  it("the site shows no date: nothing older than the record", async () => {
    recordAppliedElsewhere(t.db, P, loadProfileOrThrow(P), { site: "linkedin", url: "https://www.linkedin.com/jobs/view/1/", company: "Acme", title: "Backend Engineer" }, at("12-10"));
    mails = [{ uid: 1, subject: "Earlier", date: at("12-09") }, { uid: 2, subject: "Later", date: at("12-11") }];
    expect(await sync()).toMatchObject({ new: 1, ignored: 1 });
    expect(subjects()).toEqual(["Later"]);
  });

  it("the agent's submit counts from the click, not from the day the job was found", async () => {
    const { app } = acme({ status: "queued", day: "12-01" });
    recordStatusChange(t.db, { applicationId: app.id, profile: P, from: "queued", to: "applying", by: "agent", now: at("12-10") });
    expect(matchableApplications(t.db, P)[0]!.relevance).toMatchObject({ since: at("12-10").toISOString(), open: true, ats: ["greenhouse"] });
    mails = [{ uid: 1, subject: "Before", date: at("12-09") }, { uid: 2, subject: "After", date: at("12-11") }];
    expect(await sync()).toMatchObject({ new: 1, ignored: 1 });
  });

  it("a second application of the same day does not bring stored mail in twice", async () => {
    acme();
    mails = [{ uid: 1, subject: "First" }];
    await sync();
    seedApplication(t.db, P, { company: "Acme", title: "Data Engineer", status: "applied" });
    expect(await sync()).toMatchObject({ new: 0, ignored: 0 });
    expect(listEmails(t.db, P)).toHaveLength(1);
  });

  it("a changed company name is looked for again", async () => {
    const { app } = seedApplication(t.db, P, { company: "Unknown Ltd", title: "Dev", status: "applied" });
    mails = [{ uid: 1, subject: "Hello" }];
    expect(await sync()).toMatchObject({ new: 0, ignored: 1 });
    t.db.prepare("UPDATE jobs SET company = 'Acme' WHERE id = ?").run(app.jobId);
    expect(await sync()).toMatchObject({ new: 1 });
  });
});

describe("another mailbox", () => {
  it("the cursor of the old account is not used although UIDVALIDITY is the same", async () => {
    acme();
    mails = [{ uid: 900, subject: "Old box" }];
    await sync();
    writeEnv(tmp.dir(), { JAT_IMAP_USER: "someone.else@example.test" });
    mails = [{ uid: 3, subject: "New box", messageId: "<new@box>" }];
    expect(await sync()).toMatchObject({ new: 1 });
    expect(getMailSync(t.db, P)?.lastUid).toBe(3);
  });
});

describe("rows an older version stored", () => {
  it("irrelevant ones are removed once; linked, used and relevant ones stay", async () => {
    const { app } = acme();
    const stored = (n: number, from: string, subject: string) =>
      insertEmail(t.db, { profile: P, messageId: `<old-${n}>`, fromAddr: from, fromDomain: from.split("@")[1]!, subject, receivedAt: at("12-05"), text: `old body ${n}` });
    stored(1, "zeynep@gmail.com", "Doktor randevusu");
    const unmatched = stored(2, "ekstre@bankam.com.tr", "Ekstreniz hazir");
    classifyEmail(t.db, P, unmatched.id, { class: "other", confidence: 0.9, applicationId: null });
    const linked = stored(3, "recruiter@gmail.com", "Merhaba");
    classifyEmail(t.db, P, linked.id, { class: "interview", confidence: 0.9, applicationId: app.id });
    seedEmail(t.db, P, { subject: "Relevant" });

    expect(await sync()).toMatchObject({ new: 0, removed: 2 });
    expect(subjects()).toEqual(["Merhaba", "Relevant"]);
    const bytes = databaseBytes();
    for (const gone of ["Doktor", "Ekstreniz", "old body 1", "old body 2"]) expect(bytes, gone).not.toContain(gone);

    stored(4, "zeynep@gmail.com", "Later");
    expect(await sync()).not.toHaveProperty("removed");
    expect(subjects()).toContain("Later");
  });
});

it("updateApplication: the site of the form tells which ATS it was", () => {
  const { app } = seedApplication(t.db, P, { company: "Acme", title: "Dev", status: "applied", applyUrl: "https://acme.com/jobs?gh_jid=12" });
  updateApplication(t.db, P, app.id, { applySite: "ashby" });
  expect(matchableApplications(t.db, P)[0]!.relevance.ats).toEqual(["ashby", "greenhouse"]);
});
