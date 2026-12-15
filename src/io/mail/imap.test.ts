import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeBlacklist, makeProfile } from "@/core/rules/testing";
import { getApplication, getMailSync, listEmails } from "@/io/db/repo";
import { type TempDb, openTempDb } from "@/io/db/repo/test-db";
import { readMailConfig } from "@/io/mail/env";
import { MailError } from "@/io/mail/errors";
import { createImapClient, imapOptions, syncMailbox, testAndRecord, testConnection } from "@/io/mail/imap";
import { makeMailPreflightCheck } from "@/io/mail/preflight";
import { type FakeMail, type FakeMailbox, fakeImap, seedApplication, TEST_PASSWORD, writeEnv } from "@/io/mail/testing";
import { type TempProfiles, useTempProfiles } from "@/io/profile/testing";

const P = "example";
const NOW = new Date("2026-12-14T08:30:00.000Z");

let tmp: TempProfiles;
let t: TempDb;
beforeEach(() => {
  t = openTempDb();
  tmp = useTempProfiles([P]);
  writeEnv(tmp.dir());
});
afterEach(() => {
  tmp.cleanup();
  t.cleanup();
});

const box = (mails: FakeMail[], extra: Partial<FakeMailbox> = {}): FakeMailbox => ({ uidValidity: 7n, mails, ...extra });

function sync(mailbox: FakeMailbox, opts: { since?: Date; now?: Date } = {}) {
  const imap = fakeImap(mailbox);
  return { imap, result: syncMailbox(P, { db: t.db, now: NOW, createClient: imap.factory, ...opts }) };
}

const authError = () =>
  Object.assign(new Error(`LOGIN failed for ${TEST_PASSWORD}`), {
    authenticationFailed: true,
    serverResponseCode: "AUTHENTICATIONFAILED",
    executedCommand: `A LOGIN "x" "${TEST_PASSWORD}"`,
  });
const netError = () => Object.assign(new Error(`connect ${TEST_PASSWORD}`), { code: "ECONNREFUSED" });

async function caught(promise: Promise<unknown>): Promise<MailError> {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  if (!(err instanceof MailError)) throw new Error(`expected a MailError, got ${String(err)}`);
  return err;
}

describe("client options", () => {
  it("always TLS, never logs", async () => {
    const config = readMailConfig(P);
    expect(imapOptions(config)).toMatchObject({ secure: true, logger: false, emitLogs: false, host: "imap.example.test", port: 993 });
    expect(imapOptions({ ...config, port: 143 })).toMatchObject({ secure: false, doSTARTTLS: true });
    const client = await createImapClient(config); // not connected
    expect(client.usable).toBe(false);
    client.close();
  });
});

describe("testConnection", () => {
  it("logs in, opens the inbox read-only and leaves", async () => {
    const imap = fakeImap(box([]));
    expect(await testAndRecord(P, { createClient: imap.factory, db: t.db, now: NOW })).toEqual({ ok: true });
    expect(imap.calls).toEqual(["connect", 'mailboxOpen INBOX {"readOnly":true}', "logout", "close"]);
    expect(getMailSync(t.db, P)).toMatchObject({ lastTestOkAt: NOW.toISOString(), lastError: null });
  });

  it.each([
    ["wrong password", { connect: authError() }, "MAIL_AUTH_FAILED", "AUTHENTICATIONFAILED"],
    ["temporary refusal", { connect: Object.assign(authError(), { serverResponseCode: "UNAVAILABLE" }) }, "MAIL_CONNECT_FAILED", "UNAVAILABLE"],
    ["no network", { connect: netError() }, "MAIL_CONNECT_FAILED", "ECONNREFUSED"],
    ["no inbox", { mailboxOpen: new Error(TEST_PASSWORD) }, "MAIL_CONNECT_FAILED", undefined],
  ])("%s", async (_, fail, code, reason) => {
    const imap = fakeImap(box([], { fail }));
    const result = await testAndRecord(P, { createClient: imap.factory, db: t.db });
    expect(result).toMatchObject({ ok: false, code });
    expect(result.ok ? null : result.details?.reason).toBe(reason);
    expect(JSON.stringify(result)).not.toContain(TEST_PASSWORD);
    expect(getMailSync(t.db, P)).toMatchObject({ lastTestOkAt: null, lastError: code });
    expect(imap.calls.at(-1)).toBe("close");
  });

  it("missing .env never reaches the network", async () => {
    writeEnv(tmp.dir(), { JAT_IMAP_PASSWORD: "" });
    const imap = fakeImap(box([]));
    expect(await testConnection(P, { createClient: imap.factory })).toMatchObject({ ok: false, code: "MAIL_NOT_CONFIGURED" });
    expect(imap.calls).toEqual([]);
  });
});

describe('preflight check "mail"', () => {
  const ctx = { profile: P, data: undefined, now: NOW };
  it("passes on a working connection", async () => {
    expect(await makeMailPreflightCheck({ createClient: fakeImap(box([])).factory })(ctx)).toEqual({ problems: [] });
  });
  it("names the problem in Turkish, without the password", async () => {
    const check = makeMailPreflightCheck({ createClient: fakeImap(box([], { fail: { connect: authError() } })).factory });
    const { problems } = await check(ctx);
    expect(problems).toEqual([{ code: "MAIL_AUTH_FAILED", file: ".env", path: "", message_tr: expect.stringContaining("uygulama şifresi") }]);
    expect(JSON.stringify(problems)).not.toContain(TEST_PASSWORD);
  });
});

describe('preflight warning "MAIL_ADDRESS_MISMATCH"', () => {
  const check = (email: string) =>
    makeMailPreflightCheck({ createClient: fakeImap(box([])).factory })({
      profile: P,
      data: { profile: makeProfile({ email }), answers: { custom: [] } as never, blacklist: makeBlacklist() },
      now: NOW,
    });
  it("applications go out with another address than the mailbox that is read", async () => {
    expect((await check("Other@example.test")).warnings).toMatchObject([{ code: "MAIL_ADDRESS_MISMATCH" }]);
    expect(await check("Owner.Jobs@example.test")).toEqual({ problems: [] });
  });
});

describe("syncMailbox", () => {
  // Every fake mail without a sender comes from jobs@acme.test.
  beforeEach(() => {
    seedApplication(t.db, P, { company: "Acme", title: "Backend Engineer", status: "applied" });
  });

  it("first sync: since the oldest application, read-only, text cleaned, cursor stored", async () => {
    const { imap, result } = sync(
      box([
        { uid: 3, date: new Date("2026-08-01T09:00:00.000Z") },
        {
          uid: 5,
          from: { name: 'Acme "HR"', address: "Jobs@Mail.Acme.com" },
          subject: "Your\r\n application",
          plain: "Thanks.\n\nOn Mon, 1 Dec 2026, Enes <e@x.test> wrote:\n> hi",
          html: "<p>ignored</p>",
        },
        { uid: 6, html: "<p>Only <b>HTML</b></p>" },
      ]),
    );
    expect(await result).toEqual({ new: 2, ignored: 0, last_synced_at: NOW.toISOString() });
    expect(imap.calls[1]).toBe('mailboxOpen INBOX {"readOnly":true}');
    expect(imap.calls[2]).toBe('search {"since":"2026-11-30T09:00:00.000Z"} {"uid":true}');
    expect(imap.forbidden).toEqual([]);
    const [html, plain] = listEmails(t.db, P);
    expect(plain).toMatchObject({
      uid: 5,
      uidvalidity: 7,
      messageId: "<m5@example.test>",
      fromAddr: "Acme HR <Jobs@Mail.Acme.com>",
      fromDomain: "mail.acme.com",
      subject: "Your application",
      receivedAt: "2026-12-10T09:00:00.000Z",
      text: "Thanks.",
      class: null,
      processedAt: null,
    });
    expect(html!.text).toBe("Only HTML");
    expect(getMailSync(t.db, P)).toMatchObject({ uidvalidity: 7, lastUid: 6, lastSyncedAt: NOW.toISOString(), lastError: null });
  });

  it("later syncs fetch only newer UIDs, even when the server repeats the newest mail", async () => {
    const mailbox = box([{ uid: 5 }, { uid: 6 }]);
    await sync(mailbox).result;
    const quiet = sync(mailbox);
    expect(await quiet.result).toMatchObject({ new: 0 });
    expect(quiet.imap.calls.filter((c) => c.startsWith("search"))).toEqual(['search {"uid":"7:*"} {"uid":true}']);
    expect(quiet.imap.calls.some((c) => c.startsWith("fetchAll"))).toBe(false);
    mailbox.mails.push({ uid: 9 });
    expect(await sync(mailbox).result).toMatchObject({ new: 1 });
    expect(getMailSync(t.db, P)?.lastUid).toBe(9);
  });

  it("a UIDVALIDITY change starts over without duplicates", async () => {
    await sync(box([{ uid: 100, messageId: "<a@x>" }, { uid: 101, messageId: null, subject: "No id" }])).result;
    const changed = sync(
      box(
        [
          { uid: 1, messageId: "<a@x>" },
          { uid: 2, messageId: null, subject: "No id" },
          { uid: 3, messageId: "<b@x>" },
        ],
        { uidValidity: 8n },
      ),
    );
    expect(await changed.result).toMatchObject({ new: 1 });
    expect(changed.imap.calls.some((c) => c.startsWith('search {"since"'))).toBe(true);
    expect(changed.imap.calls.filter((c) => c.startsWith("download"))).toHaveLength(1); // only the new one
    expect(listEmails(t.db, P)).toHaveLength(3);
    expect(getMailSync(t.db, P)).toMatchObject({ uidvalidity: 8, lastUid: 3 });
  });

  it("--since also reads what came after the cursor, so nothing is skipped", async () => {
    await sync(box([{ uid: 5 }])).result;
    const mailbox = box([
      { uid: 5 },
      { uid: 6, date: new Date("2026-12-11T09:00:00.000Z") },
      { uid: 7, date: new Date("2026-12-14T07:00:00.000Z") },
    ]);
    expect(await sync(mailbox, { since: new Date("2026-12-14T00:00:00.000Z") }).result).toMatchObject({ new: 2 });
  });

  it("an interrupted sync keeps the finished batches and continues after them", async () => {
    const mails = Array.from({ length: 210 }, (_, i) => ({ uid: i + 1 }));
    const broken = sync(box(mails, { fail: { fetchAll: netError() }, fetchesBeforeFailure: 2 }));
    expect(await caught(broken.result)).toMatchObject({ code: "MAIL_CONNECT_FAILED", details: { reason: "ECONNREFUSED" } });
    expect(getMailSync(t.db, P)).toMatchObject({ lastUid: 200, lastSyncedAt: null, lastError: "MAIL_CONNECT_FAILED" });
    expect(listEmails(t.db, P)).toHaveLength(200);
    expect(await sync(box(mails)).result).toMatchObject({ new: 10 });
    expect(getMailSync(t.db, P)).toMatchObject({ lastUid: 210, lastError: null });
  });

  it("a refused search is an error, not an empty mailbox", async () => {
    const r = sync(box([{ uid: 5 }], { searchResult: false }));
    expect((await caught(r.result)).code).toBe("MAIL_CONNECT_FAILED");
    expect(getMailSync(t.db, P)?.lastUid).toBeNull();
  });

  it("a mail whose body cannot be read is stored without text", async () => {
    expect(await sync(box([{ uid: 5, broken: true }, { uid: 6, plain: "ok" }])).result).toMatchObject({ new: 2 });
    expect(listEmails(t.db, P).map((m) => m.text).sort()).toEqual(["", "ok"]);
  });

  it("looks back 60 days at most", async () => {
    seedApplication(t.db, P, { company: "Globex", title: "Dev", status: "applied", now: new Date("2026-03-01T09:00:00.000Z") });
    const { imap, result } = sync(box([]));
    await result;
    expect(imap.calls[2]).toBe('search {"since":"2026-10-15T08:30:00.000Z"} {"uid":true}');
  });

  it("a successful sync sweeps applications silent for 30 days; a failed one does not", async () => {
    const old = seedApplication(t.db, P, { company: "Acme", title: "Dev", status: "applied", now: new Date("2026-11-01T09:00:00.000Z") });
    const recent = seedApplication(t.db, P, { company: "Globex", title: "Dev", status: "applied" });
    await caught(sync(box([], { fail: { connect: netError() } })).result);
    expect(getApplication(t.db, P, old.app.id)!.status).toBe("applied");
    await sync(box([])).result;
    expect(getApplication(t.db, P, old.app.id)!.status).toBe("silent");
    expect(getApplication(t.db, P, recent.app.id)!.status).toBe("applied");
  });

  it("failures carry a code, keep the last success and never the password", async () => {
    await sync(box([])).result;
    const err = await caught(sync(box([], { fail: { connect: authError() } }), { now: new Date("2026-12-15T08:00:00.000Z") }).result);
    expect(err.code).toBe("MAIL_AUTH_FAILED");
    expect(`${err.message} ${err.stack} ${JSON.stringify(err)}`).not.toContain(TEST_PASSWORD);
    expect(getMailSync(t.db, P)).toMatchObject({ lastSyncedAt: NOW.toISOString(), lastError: "MAIL_AUTH_FAILED" });
  });
});
