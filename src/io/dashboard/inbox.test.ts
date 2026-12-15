import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seedProfile } from "@/cli/commands/dev-seed";
import { classifyEmail, getApplication, getEmail } from "@/io/db/repo";
import { openTempDb, type TempDb } from "@/io/db/repo/test-db";
import {
  countImportantRecent,
  INBOX_PAGE_SIZE,
  INBOX_TEXT_LIMIT,
  listInbox,
  loadInboxMail,
  loadMailSyncView,
  parseInboxTab,
  recentApplicationChoices,
} from "@/io/dashboard/inbox";
import { linkMailByOwner, mailErrorText, syncNow } from "@/io/dashboard/inbox-actions";
import { MailError } from "@/io/mail/errors";
import { fakeImap, seedApplication, seedEmail, TEST_PASSWORD, writeEnv } from "@/io/mail/testing";
import { useTempProfiles, type TempProfiles } from "@/io/profile/testing";

const P = "example";
const NOW = new Date("2026-12-14T12:00:00.000Z");

let t: TempDb;
let tp: TempProfiles;
beforeEach(() => {
  tp = useTempProfiles();
  t = openTempDb();
  seedProfile(t.db, P, "full", NOW);
});
afterEach(() => {
  t.cleanup();
  tp.cleanup();
});

describe("listInbox tabs on seeded data", () => {
  it("Önemli: interview / assessment / offer mails only, newest first", () => {
    const l = listInbox(t.db, P, { tab: "onemli" });
    expect(l.rows.map((r) => r.class).sort()).toEqual(["interview", "interview", "offer"]);
    expect(l.rows.every((r) => r.important)).toBe(true);
    const times = l.rows.map((r) => r.receivedAt);
    expect([...times].sort().reverse()).toEqual(times);
    expect(l.rows[0]!.application?.company).toBeTruthy();
  });

  it("Tümü, Eşleşmeyen and Sınıflanmamış", () => {
    expect(listInbox(t.db, P, { tab: "tumu" }).total).toBe(8);
    const unmatched = listInbox(t.db, P, { tab: "eslesmeyen" });
    expect(unmatched.rows.map((r) => r.class).sort()).toEqual(["other", "verification"]);
    expect(unmatched.rows.every((r) => r.linkable && r.application === null)).toBe(true);
    const pending = listInbox(t.db, P, { tab: "siniflanmamis" });
    expect(pending.total).toBe(1);
    expect(pending.rows[0]!.class).toBeNull();
    expect(pending.rows[0]!.linkable).toBe(false);
    expect(pending.counts).toEqual({ onemli: 3, tumu: 8, eslesmeyen: 2, siniflanmamis: 1 });
  });

  it("is scoped to the profile and unknown tabs fall back to Önemli", () => {
    expect(listInbox(t.db, "other", { tab: "tumu" }).total).toBe(0);
    expect(parseInboxTab("x")).toBe("onemli");
    expect(parseInboxTab("tumu")).toBe("tumu");
  });

  it("pages by 50 and truncates long text", () => {
    for (let i = 0; i < 60; i++) seedEmail(t.db, P, { at: new Date(NOW.getTime() - i * 1000), text: "x".repeat(INBOX_TEXT_LIMIT + 5) });
    const first = listInbox(t.db, P, { tab: "tumu" });
    expect(first.rows).toHaveLength(INBOX_PAGE_SIZE);
    expect(first.pageCount).toBe(2);
    expect(first.rows[0]!.textTruncated).toBe(true);
    expect(first.rows[0]!.text).toHaveLength(INBOX_TEXT_LIMIT);
    expect(listInbox(t.db, P, { tab: "tumu", page: 9 }).page).toBe(2);
  });

  it("counts important mails of the last 7 days", () => {
    expect(countImportantRecent(t.db, P, NOW)).toBeGreaterThan(0);
    expect(countImportantRecent(t.db, P, new Date("2027-06-01T00:00:00Z"))).toBe(0);
  });

  it("returns mail text as is (plain text, escaping is the page's job)", () => {
    const m = seedEmail(t.db, P, { text: "<script>alert(1)</script> https://evil.test/x" });
    expect(loadInboxMail(t.db, P, m.id)!.text).toBe("<script>alert(1)</script> https://evil.test/x");
  });
});

describe("recentApplicationChoices", () => {
  it("labels: company — title — status", () => {
    const choices = recentApplicationChoices(t.db, P);
    expect(choices.length).toBeGreaterThan(5);
    expect(choices[0]!.label.split(" — ")).toHaveLength(3);
  });
});

describe("linkMailByOwner", () => {
  function unmatched(mailClass: "interview" | "other") {
    const { app } = seedApplication(t.db, P, { company: "Linkco", title: "Engineer", status: "applied" });
    const mail = seedEmail(t.db, P);
    classifyEmail(t.db, P, mail.id, { class: mailClass, confidence: 0.5, applicationId: null, now: NOW });
    return { app, mail };
  }

  it("applies the stored class's transition and reports before and after", async () => {
    const { app, mail } = unmatched("interview");
    const res = await linkMailByOwner(P, mail.id, app.id, { db: t.db, now: NOW });
    expect(res.outcome.ok).toBe(true);
    expect(res.before).toBe("başvuruldu");
    expect(res.after).toBe("mülakat");
    expect(res.outcome.ok && res.outcome.message).toContain("başvuruldu → mülakat");
    expect(getApplication(t.db, P, app.id)!.status).toBe("interview");
    expect(getEmail(t.db, P, mail.id)!.applicationId).toBe(app.id);
    // the mail left the unmatched tab
    expect(listInbox(t.db, P, { tab: "eslesmeyen" }).rows.map((r) => r.id)).not.toContain(mail.id);
  });

  it("a matched mail can be moved to another application", async () => {
    const { app, mail } = unmatched("interview");
    const other = seedApplication(t.db, P, { company: "Otherco", title: "Engineer", status: "applied" });
    await linkMailByOwner(P, mail.id, app.id, { db: t.db, now: NOW });
    expect(loadInboxMail(t.db, P, mail.id)).toMatchObject({ linkable: false, relinkable: true, application: { id: app.id } });
    const res = await linkMailByOwner(P, mail.id, other.app.id, { db: t.db, now: NOW });
    expect(res.outcome.ok && res.outcome.message).toContain(`önceki başvurusunun (#${app.id})`);
    expect(loadInboxMail(t.db, P, mail.id)!.application!.id).toBe(other.app.id);
    expect(getApplication(t.db, P, app.id)!.notes).toHaveLength(1);
  });

  it("class other links without moving the application", async () => {
    const { app, mail } = unmatched("other");
    const res = await linkMailByOwner(P, mail.id, app.id, { db: t.db, now: NOW });
    expect(res.outcome.ok && res.outcome.message).toContain("değişmedi");
    expect(getApplication(t.db, P, app.id)!.status).toBe("applied");
  });

  it("Turkish errors for an unclassified mail and unknown ids", async () => {
    const { app } = unmatched("other");
    const raw = seedEmail(t.db, P);
    const notClassified = await linkMailByOwner(P, raw.id, app.id, { db: t.db, now: NOW });
    expect(notClassified.outcome).toEqual({ ok: false, error: expect.stringContaining("sınıflanmadı") });
    const noMail = await linkMailByOwner(P, 99999, app.id, { db: t.db, now: NOW });
    expect(noMail.outcome).toEqual({ ok: false, error: "Mail bulunamadı." });
    const noApp = await linkMailByOwner(P, raw.id, 99999, { db: t.db, now: NOW });
    expect(noApp.outcome).toEqual({ ok: false, error: "Başvuru bulunamadı." });
  });
});

describe("syncNow", () => {
  it("fetches new mail, reports the count, classifies nothing", async () => {
    writeEnv(tp.dir());
    seedApplication(t.db, P, { company: "Acme", title: "Engineer", status: "applied" });
    const imap = fakeImap({ uidValidity: 9n, mails: [{ uid: 1, subject: "Hello", plain: "Hi there" }, { uid: 2, plain: "Second" }, { uid: 3, from: { address: "friend@gmail.com" } }] });
    const res = await syncNow(P, { db: t.db, now: NOW, createClient: imap.factory });
    expect(res).toEqual({ ok: true, message: expect.stringContaining("2 yeni mail") });
    expect(listInbox(t.db, P, { tab: "siniflanmamis" }).rows.map((r) => r.subject).sort()).toEqual(["Hello", "Mail 2", "Online değerlendirme daveti"]);
    expect(imap.forbidden).toEqual([]);
    expect(loadMailSyncView(t.db, P).lastError).toBeNull();
    const again = await syncNow(P, { db: t.db, now: NOW, createClient: imap.factory });
    expect(again).toEqual({ ok: true, message: "Başvurularla ilgili yeni mail yok." });
  });

  it("MAIL_NOT_CONFIGURED points to the settings card and stores the error for the strip", async () => {
    const res = await syncNow(P, { db: t.db, now: NOW, createClient: fakeImap({ uidValidity: 1n, mails: [] }).factory });
    expect(res.ok).toBe(false);
    expect(!res.ok && res.error).toContain("Ayarlar > Başvuru e-postası");
    expect(loadMailSyncView(t.db, P).lastError).toContain("Ayarlar > Başvuru e-postası");
  });

  it("auth and connection failures: Turkish text, no secret anywhere", async () => {
    writeEnv(tp.dir());
    const auth = Object.assign(new Error(`LOGIN failed ${TEST_PASSWORD}`), { authenticationFailed: true, serverResponseCode: "AUTHENTICATIONFAILED" });
    const a = await syncNow(P, { db: t.db, now: NOW, createClient: fakeImap({ uidValidity: 1n, mails: [], fail: { connect: auth } }).factory });
    expect(!a.ok && a.error).toContain("giriş yapılamadı");
    const net = Object.assign(new Error(`connect ${TEST_PASSWORD}`), { code: "ECONNREFUSED" });
    const c = await syncNow(P, { db: t.db, now: NOW, createClient: fakeImap({ uidValidity: 1n, mails: [], fail: { connect: net } }).factory });
    expect(!c.ok && c.error).toContain("bağlanılamadı");
    const shown = JSON.stringify([a, c, loadMailSyncView(t.db, P)]);
    expect(shown).not.toContain(TEST_PASSWORD);
    expect(shown).not.toContain("owner.jobs@example.test");
  });

  it("an unexpected error never leaks its message", () => {
    expect(mailErrorText(new Error(`boom ${TEST_PASSWORD}`))).not.toContain(TEST_PASSWORD);
    expect(mailErrorText(new MailError("STALE_WRITE", "x"))).toContain("değişti");
  });
});
