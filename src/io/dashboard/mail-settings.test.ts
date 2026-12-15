import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { imapServerFor } from "@/core/mail/provider";
import { PREFLIGHT_KV_KEY, type PreflightReport } from "@/core/profile/preflight";
import { loadMailCard, removeMailPassword, saveMailSettings } from "@/io/dashboard/mail-settings";
import { getMailSync, kvGet, kvSet, upsertMailSync } from "@/io/db/repo";
import { type TempDb, openTempDb } from "@/io/db/repo/test-db";
import { ENV_FILE, mailEnvPath, readMailConfig } from "@/io/mail/env";
import { type FakeMailbox, fakeImap, TEST_PASSWORD, writeEnv } from "@/io/mail/testing";
import { loadProfileOrThrow } from "@/io/profile/load";
import { type TempProfiles, useTempProfiles } from "@/io/profile/testing";

const P = "example";
const NOW = new Date("2026-12-14T08:30:00.000Z");
const ADDRESS = "owner@example.test";

let tmp: TempProfiles;
let t: TempDb;
beforeEach(() => {
  t = openTempDb();
  tmp = useTempProfiles([P]);
});
afterEach(() => {
  // Whatever a test did: the password is in no file of the database.
  const dir = path.dirname(t.file);
  for (const f of readdirSync(dir)) expect(readFileSync(path.join(dir, f)).includes(TEST_PASSWORD), f).toBe(false);
  tmp.cleanup();
  t.cleanup();
});

const refused = () =>
  Object.assign(new Error(`LOGIN failed for ${TEST_PASSWORD}`), { authenticationFailed: true, serverResponseCode: "AUTHENTICATIONFAILED" });

/** Submits the card; the password must not be in the answer. */
async function save(fields: Record<string, string>, box: Partial<FakeMailbox> = {}) {
  const fd = new FormData();
  for (const [k, v] of Object.entries({ address: ADDRESS, host: "imap.example.test", port: "993", password: TEST_PASSWORD, ...fields })) fd.set(k, v);
  const imap = fakeImap({ uidValidity: 1n, mails: [], ...box });
  const state = await saveMailSettings(P, fd, { db: t.db, now: NOW, createClient: imap.factory });
  expect(JSON.stringify(state)).not.toContain(TEST_PASSWORD);
  return { state, imap };
}
const view = () => {
  const v = loadMailCard(t.db, P);
  expect(JSON.stringify(v)).not.toContain(TEST_PASSWORD);
  return v;
};

describe("imapServerFor", () => {
  it.each([
    ["a@gmail.com", "imap.gmail.com"],
    ["A@GoogleMail.com ", "imap.gmail.com"],
    ["a@icloud.com", "imap.mail.me.com"],
    ["a@me.com", "imap.mail.me.com"],
    ["a@mac.com", "imap.mail.me.com"],
  ])("%s", (address, host) => expect(imapServerFor(address)).toEqual({ host, port: 993 }));
  it.each(["a@company.com", "gmail.com", "", "a@constructor", "a@gmail.com.evil.test"])("asks for %j", (a) => expect(imapServerFor(a)).toBeNull());
});

describe("saving", () => {
  it("stores the account outside the repo, writes profile.email and connects", async () => {
    expect(view()).toMatchObject({ address: "", status: "none", hasPassword: false, testedAt: null });
    const { state, imap } = await save({});
    expect(state).toMatchObject({ status: "connected", errors: {} });
    expect(imap.calls).toEqual(["connect", 'mailboxOpen INBOX {"readOnly":true}', "logout", "close"]);
    expect(readMailConfig(P)).toMatchObject({ host: "imap.example.test", port: 993, user: ADDRESS });
    expect(loadProfileOrThrow(P).profile.email).toBe(ADDRESS);
    expect(readFileSync(path.join(tmp.dir(), "profile.yaml"), "utf8")).toContain(`email: "${ADDRESS}"   # ZORUNLU`);
    expect(existsSync(path.join(tmp.dir(), ENV_FILE))).toBe(false);
    expect(view()).toEqual({
      address: ADDRESS, host: "imap.example.test", port: "993", hasPassword: true,
      status: "connected", error: null, testedAt: NOW.toISOString(), otherMailbox: null,
    });
  });

  it("a refused login: Turkish reason, shown on the card, the password in neither", async () => {
    const { state } = await save({}, { fail: { connect: refused() } });
    expect(state).toMatchObject({ status: "error", message: expect.stringContaining("giriş yapılamadı") });
    expect(view()).toMatchObject({ status: "error", error: expect.stringContaining("giriş yapılamadı"), testedAt: NOW.toISOString(), hasPassword: true });
  });

  it("Gmail: the server is known, the groups are joined, a normal password is refused", async () => {
    const wrong = await save({ address: "ayse@gmail.com", host: "evil.test", password: "Normal-Sifrem1" });
    expect(wrong.state.errors).toEqual({ password: expect.stringContaining("16 harf") });
    expect(existsSync(mailEnvPath(P))).toBe(false);
    const { state } = await save({ address: "ayse@gmail.com", host: "evil.test", password: "abcd efgh ijkl mnop" });
    expect(state.status).toBe("connected");
    expect(readMailConfig(P).host).toBe("imap.gmail.com");
    expect(readMailConfig(P).password.reveal()).toBe("abcdefghijklmnop");
  });

  it.each([
    [{ address: "not an address" }, "address"],
    [{ address: "adsoyad.jobs@gmail.com" }, "address"],
    [{ host: "" }, "host"],
    [{ host: "http://x/" }, "host"],
    [{ port: "99999" }, "port"],
    [{ password: `${TEST_PASSWORD}\nJAT_IMAP_HOST=evil.test` }, "password"],
  ])("%j is refused and nothing is written", async (fields, field) => {
    const { state, imap } = await save(fields);
    expect(state.status).toBe("error");
    expect(Object.keys(state.errors)).toEqual([field]);
    expect(imap.calls).toEqual([]);
    expect(existsSync(mailEnvPath(P))).toBe(false);
    expect(loadProfileOrThrow(P).profile.email).toBe("adsoyad.jobs@gmail.com");
  });

  it("only the address: saved without asking for a server, nothing to test yet", async () => {
    const { state, imap } = await save({ password: "", host: "" });
    expect(state).toMatchObject({ status: "saved", message: expect.stringContaining("uygulama şifresini de gir") });
    expect(imap.calls).toEqual([]);
    expect(view()).toMatchObject({ address: ADDRESS, status: "none" });
  });

  it("an empty password keeps the stored one, but never for another address or server", async () => {
    await save({});
    expect((await save({ password: "" })).state.status).toBe("connected");
    const changes: Record<string, string>[] = [{ address: "other@example.test" }, { host: "imap.evil.test" }, { port: "143" }];
    for (const change of changes) {
      const { state, imap } = await save({ password: "", ...change });
      expect(state.errors).toEqual({ password: expect.stringContaining("yeni uygulama şifresini gir") });
      expect(imap.calls).toEqual([]);
    }
    expect(readMailConfig(P).user).toBe(ADDRESS);
  });

  it("another account does not inherit the last sync", async () => {
    await save({});
    upsertMailSync(t.db, P, { lastSyncedAt: NOW });
    await save({ password: "" });
    expect(getMailSync(t.db, P)?.lastSyncedAt).not.toBeNull();
    await save({ address: "other@example.test" });
    expect(getMailSync(t.db, P)?.lastSyncedAt).toBeNull();
  });

  it("the copy in the profile folder goes once the new one works, not before", async () => {
    writeEnv(tmp.dir());
    const legacy = () => readFileSync(path.join(tmp.dir(), ENV_FILE), "utf8");
    await save({}, { fail: { connect: refused() } });
    expect(legacy()).toContain(TEST_PASSWORD);
    await save({});
    expect(legacy()).not.toContain(TEST_PASSWORD);
  });

  it("says when applications use another address than the mailbox", () => {
    writeEnv(tmp.dir(), { JAT_IMAP_USER: "box@example.test" });
    expect(view()).toMatchObject({ address: "box@example.test", status: "untested", otherMailbox: null });
    return save({ password: "", address: ADDRESS }).then(({ state }) => expect(state.errors.password).toBeTruthy());
  });
});

describe("the cached preflight", () => {
  const report = (checks: string[]): PreflightReport => ({
    ok: false,
    profile: P,
    problems: [
      { code: "MAIL_NOT_CONFIGURED", file: ENV_FILE, path: "", message_tr: "eski" },
      { code: "CV_IS_EXAMPLE", file: "cv/main.tex", path: "", message_tr: "cv" },
    ],
    warnings: [],
    checked_at: "2026-12-14T08:00:00.000Z",
    checks,
    skipped: [],
  });
  const cached = () => kvGet<PreflightReport>(t.db, P, PREFLIGHT_KV_KEY)!.value;

  it("loses its mail problem after a working test and gets it back when the password is deleted", async () => {
    kvSet(t.db, P, PREFLIGHT_KV_KEY, report(["fields", "cv", "mail"]));
    await save({});
    expect(cached().problems.map((p) => p.code)).not.toContain("MAIL_NOT_CONFIGURED");
    expect(cached().problems.map((p) => p.code)).toContain("CV_IS_EXAMPLE");
    expect(cached()).toMatchObject({ ok: false, checked_at: "2026-12-14T08:00:00.000Z" });

    expect(await removeMailPassword(P, { db: t.db, now: NOW })).toMatchObject({ status: "saved" });
    expect(cached().problems.map((p) => p.code)).toContain("MAIL_NOT_CONFIGURED");
    expect(existsSync(mailEnvPath(P))).toBe(false);
    expect(view()).toMatchObject({ address: ADDRESS, status: "none", hasPassword: false, testedAt: null });
  });

  it("a report that never checked the mailbox is not made to look as if it had", async () => {
    kvSet(t.db, P, PREFLIGHT_KV_KEY, { ...report(["fields", "cv"]), problems: [] });
    await save({}, { fail: { connect: refused() } });
    expect(cached().problems.filter((p) => p.file === ENV_FILE)).toEqual([]);
    expect(cached().checks).toEqual(["fields", "cv"]);
  });
});
