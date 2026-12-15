import { createHash } from "node:crypto";
import type { ImapFlowOptions } from "imapflow";
import { findTextParts, mailText, type MimeNode, tidy } from "@/core/mail/text";
import { sweepSilent } from "@/io/applications/transitions";
import { getDb } from "@/io/db/client";
import { type Db, getEmailByMessageId, getMailSync, kvSet, type NewEmail, saveSyncedEmails, tx, upsertMailSync } from "@/io/db/repo";
import { type MailApplication, matchableApplications } from "@/io/mail/applications";
import { type MailConfig, readMailConfig } from "@/io/mail/env";
import { isConnectionCode, MailError, type MailConnectionCode, toMailError } from "@/io/mail/errors";
import { accountKey, isRelevant, loadScan, removeIrrelevantMail, saveScan, scanState, unscannedApps } from "@/io/mail/scan";
import { existingProfileDir } from "@/io/profile/names";

/**
 * The application mailbox, strictly read-only (RULES §12.3): the folder is opened with EXAMINE and
 * bodies are fetched with BODY.PEEK (imapflow always peeks), so no flag changes, nothing moves,
 * nothing is sent. ImapClientLike lists every library call JAT may make; there is no writing call in it.
 *
 * It may be the owner's personal inbox: envelopes are read first, and only mail about a known
 * application (core/mail/relevance.ts) has its body fetched and is stored. Of the rest nothing is
 * kept, only how many there were.
 */

/** One folder for now; more folders need a cursor each (mail_sync has one per profile). */
export const MAIL_FOLDER = "INBOX";
/** The sync never looks further back than this on its own, however old an application is. */
export const MAX_LOOKBACK_DAYS = 60;

const DAY_MS = 24 * 60 * 60 * 1000;
const BATCH_SIZE = 200;
const MAX_PART_BYTES = 512 * 1024;
const LOGOUT_TIMEOUT_MS = 3000;

// ---------------------------------------------------------------------------------------------
// Client

export interface FetchedMessage {
  uid: number;
  size?: number | undefined;
  internalDate?: Date | string | undefined;
  envelope?:
    | {
        date?: Date | string | undefined;
        subject?: string | undefined;
        messageId?: string | undefined;
        from?: { name?: string | undefined; address?: string | undefined }[] | undefined;
      }
    | undefined;
  bodyStructure?: MimeNode | undefined;
}

/** Sender, subject, dates, Message-ID: all that is asked about a mail before it is found relevant. */
export const ENVELOPE_QUERY = { uid: true, envelope: true, internalDate: true, size: true } as const;
export const STRUCTURE_QUERY = { uid: true, bodyStructure: true } as const;
export type FetchQuery = typeof ENVELOPE_QUERY | typeof STRUCTURE_QUERY;

/** The subset of ImapFlow in use; tests pass a fake. */
export interface ImapClientLike {
  /** False once the connection is gone. */
  readonly usable: boolean;
  on(event: "error", listener: (err: Error) => void): unknown;
  connect(): Promise<void>;
  mailboxOpen(path: string, options: { readOnly: true }): Promise<{ uidValidity: bigint; uidNext?: number }>;
  search(query: { since: Date } | { uid: string }, options: { uid: true }): Promise<number[] | false | undefined>;
  fetchAll(range: string, query: FetchQuery, options: { uid: true }): Promise<FetchedMessage[]>;
  download(
    range: string,
    part: string,
    options: { uid: true; maxBytes: number },
  ): Promise<{ content?: AsyncIterable<Buffer | string> | undefined }>;
  logout(): Promise<void>;
  close(): void;
}

export type ImapClientFactory = (config: MailConfig) => ImapClientLike | Promise<ImapClientLike>;

/** TLS always: implicit, or a required STARTTLS on port 143. No logging: the log carries the session. */
export function imapOptions(config: MailConfig): ImapFlowOptions {
  const startTls = config.port === 143;
  return {
    host: config.host,
    port: config.port,
    secure: !startTls,
    ...(startTls ? { doSTARTTLS: true } : {}),
    auth: { user: config.user, pass: config.password.reveal() },
    logger: false,
    emitLogs: false,
    disableAutoIdle: true,
    connectionTimeout: 20_000,
    greetingTimeout: 15_000,
    socketTimeout: 60_000,
  };
}

/** Loaded on first use: every `jat` command and the dashboard import this module. */
export const createImapClient: ImapClientFactory = async (config) => {
  const { ImapFlow } = await import("imapflow");
  return new ImapFlow(imapOptions(config));
};

/** Runs one client call; any failure becomes a MailError without the library's message. */
async function imap<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (err) {
    throw toMailError(err);
  }
}

async function disconnect(client: ImapClientLike): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  try {
    if (client.usable) {
      const timeout = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, LOGOUT_TIMEOUT_MS);
      });
      await Promise.race([client.logout().catch(() => {}), timeout]);
    }
  } finally {
    clearTimeout(timer);
    client.close();
  }
}

interface OpenMailbox {
  client: ImapClientLike;
  uidvalidity: number;
  uidNext: number | null;
  /** Whose mailbox this is (hash). */
  account: string;
}

async function withMailbox<T>(profile: string, factory: ImapClientFactory, fn: (box: OpenMailbox) => Promise<T>): Promise<T> {
  const config = readMailConfig(profile);
  const client = await imap(async () => factory(config));
  // Without a listener a late socket error would crash the process and print the raw error.
  client.on("error", () => {});
  try {
    await imap(() => client.connect());
    const box = await imap(() => client.mailboxOpen(MAIL_FOLDER, { readOnly: true }));
    const uidvalidity = Number(box.uidValidity);
    if (!Number.isSafeInteger(uidvalidity)) throw new MailError("MAIL_CONNECT_FAILED", "the server sent no UIDVALIDITY");
    return await fn({ client, uidvalidity, uidNext: box.uidNext ?? null, account: accountKey(config) });
  } finally {
    await disconnect(client);
  }
}

// ---------------------------------------------------------------------------------------------
// Connection test

export interface MailIoOptions {
  createClient?: ImapClientFactory;
}

export type MailTestResult = { ok: true } | { ok: false; code: MailConnectionCode; message: string; details?: Record<string, unknown> };

/** Logs in and opens the folder read-only. An unknown profile still throws (ProfileError). */
export async function testConnection(profile: string, opts: MailIoOptions = {}): Promise<MailTestResult> {
  try {
    await withMailbox(profile, opts.createClient ?? createImapClient, async () => {});
    return { ok: true };
  } catch (err) {
    if (err instanceof MailError && isConnectionCode(err.code)) {
      return { ok: false, code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) };
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------------------------
// Sync

function toDate(value: Date | string | undefined): Date | null {
  if (value === undefined) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function oneLine(value: string | undefined): string | null {
  const v = tidy((value ?? "").replace(/\s+/g, " "));
  return v === "" ? null : v;
}

/** Stable across syncs and UIDVALIDITY changes, so a mail without Message-ID is not stored twice. */
function messageIdOf(m: FetchedMessage): string {
  const id = m.envelope?.messageId?.trim();
  if (id) return id;
  const date = toDate(m.envelope?.date) ?? toDate(m.internalDate);
  const key = [m.envelope?.from?.[0]?.address ?? "", date?.toISOString() ?? "", m.envelope?.subject ?? "", m.size ?? ""];
  return `<jat-${createHash("sha256").update(JSON.stringify(key)).digest("hex").slice(0, 32)}@no-message-id>`;
}

function senderOf(m: FetchedMessage): { fromAddr: string | null; fromDomain: string | null } {
  const from = m.envelope?.from?.[0];
  const address = oneLine(from?.address);
  const name = oneLine(from?.name)?.replace(/[<>"]/g, "").trim();
  const domain = address?.split("@").at(-1)?.toLowerCase() ?? "";
  return {
    fromAddr: address && name && name !== address ? `${name} <${address}>` : (address ?? name ?? null),
    fromDomain: address?.includes("@") && /^[a-z0-9.-]+\.[a-z0-9-]+$/.test(domain) ? domain : null,
  };
}

async function downloadPart(client: ImapClientLike, uid: number, part: string | undefined): Promise<string | null> {
  if (part === undefined) return null;
  const { content } = await client.download(String(uid), part, { uid: true, maxBytes: MAX_PART_BYTES });
  if (!content) return null;
  const chunks: Buffer[] = [];
  for await (const chunk of content) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}

/** Body text. A mail whose body cannot be decoded is kept without text instead of blocking the sync. */
async function readText(client: ImapClientLike, m: FetchedMessage): Promise<string> {
  if (!m.bodyStructure) return "";
  const parts = findTextParts(m.bodyStructure);
  try {
    const plain = await downloadPart(client, m.uid, parts.plain);
    const html = plain?.trim() ? null : await downloadPart(client, m.uid, parts.html);
    return mailText({ plain, html });
  } catch (err) {
    if (!client.usable) throw toMailError(err);
    return "";
  }
}

export interface SyncOptions extends MailIoOptions {
  /** Also look through mail since this day; stored mail is skipped. Default: only what is new. */
  since?: Date;
  now?: Date;
  db?: Db;
}

export interface SyncResult {
  new: number;
  /** Mail that is about no application. Nothing about it is stored. */
  ignored: number;
  last_synced_at: string;
  /** Mail an older version had stored although it is about no application; only after an upgrade. */
  removed?: number;
}

async function searchUids(client: ImapClientLike, query: { since: Date } | { uid: string }): Promise<number[]> {
  const uids = await imap(() => client.search(query, { uid: true }));
  // false = the server refused the search. Treating it as "no mail" would move the cursor past mail.
  if (!Array.isArray(uids)) throw new MailError("MAIL_CONNECT_FAILED", "the server refused the mail search");
  return uids;
}

/** The day to look back to for applications whose mail was never looked for, or null. */
function lookbackFor(apps: readonly MailApplication[], now: Date): Date | null {
  if (apps.length === 0) return null;
  const oldest = Math.min(...apps.map((a) => Date.parse(a.relevance.since)));
  // IMAP compares whole days in the server's time zone: one day more.
  return new Date(Math.max(oldest - DAY_MS, now.getTime() - MAX_LOOKBACK_DAYS * DAY_MS));
}

function earlier(a: Date | null | undefined, b: Date | null | undefined): Date | null {
  if (a && b) return a < b ? a : b;
  return a ?? b ?? null;
}

/**
 * Stores the new mail that is about an application. The cursor moves batch by batch, in ascending
 * UID order and in the same transaction as the mails. An application the last complete sync did not
 * know has the envelopes since it was sent looked through once, wherever the cursor is. A sync that
 * was interrupted repeats that; message_id keeps stored mail from coming in twice.
 */
export async function syncMailbox(profile: string, opts: SyncOptions = {}): Promise<SyncResult> {
  existingProfileDir(profile);
  const now = opts.now ?? new Date();
  const db = opts.db ?? getDb();
  const before = getMailSync(db, profile);
  const removed = removeIrrelevantMail(db, profile, now);
  try {
    const count = await withMailbox(profile, opts.createClient ?? createImapClient, async (box) => {
      const { client, uidvalidity, uidNext } = box;
      const apps = matchableApplications(db, profile);
      const scan = loadScan(db, profile);
      const state = scanState(box.account, apps);
      // UIDs of another account or UIDVALIDITY mean nothing; 0 says the mailbox was never read.
      const cursor = (scan?.account === state.account && before?.uidvalidity === uidvalidity && before.lastUid) || null;
      const since = earlier(lookbackFor(cursor === null ? apps : unscannedApps(apps, state, scan), now), opts.since);

      const found = new Set<number>();
      // Without an application no mail can be relevant: not even the envelopes are read.
      if (apps.length > 0) {
        if (since) for (const uid of await searchUids(client, { since })) found.add(uid);
        if (cursor !== null) {
          // "n:*" also returns the newest mail when nothing is newer than n
          for (const uid of await searchUids(client, { uid: `${cursor + 1}:*` })) if (uid > cursor) found.add(uid);
        }
      }
      const uids = [...found].sort((a, b) => a - b);

      let inserted = 0;
      let ignored = 0;
      const save = (emails: NewEmail[], lastUid: number) => {
        inserted += saveSyncedEmails(db, profile, { emails, uidvalidity, lastUid: Math.max(cursor ?? 0, lastUid), now }).inserted.length;
      };
      for (let i = 0; i < uids.length; i += BATCH_SIZE) {
        const batch = uids.slice(i, i + BATCH_SIZE);
        const relevant: NewEmail[] = [];
        for (const m of await imap(() => client.fetchAll(batch.join(","), ENVELOPE_QUERY, { uid: true }))) {
          const messageId = messageIdOf(m);
          if (getEmailByMessageId(db, profile, messageId)) continue;
          const mail = {
            profile,
            uid: m.uid,
            uidvalidity,
            messageId,
            ...senderOf(m),
            subject: oneLine(m.envelope?.subject),
            receivedAt: toDate(m.internalDate) ?? toDate(m.envelope?.date) ?? now,
          };
          if (isRelevant(mail, apps)) relevant.push(mail);
          else ignored++;
        }
        save(await withText(client, relevant), batch.at(-1)!);
      }
      tx(db, () => {
        // Everything below uidNext existed when the folder was opened, so the search covered it.
        save([], Math.max(uids.at(-1) ?? 0, (uidNext ?? 1) - 1));
        saveScan(db, profile, state, now);
      });
      return { new: inserted, ignored };
    });
    sweepSilent(db, profile, now); // RULES §11: at every mail sync, not only at run start
    return { ...count, last_synced_at: now.toISOString(), ...(removed > 0 ? { removed } : {}) };
  } catch (err) {
    if (err instanceof MailError && isConnectionCode(err.code)) {
      // A partly saved sync did not finish: keep the previous success time next to the error.
      upsertMailSync(db, profile, {
        lastError: err.code,
        lastSyncedAt: before?.lastSyncedAt ? new Date(before.lastSyncedAt) : null,
      });
    }
    throw err;
  }
}

/** Downloads the bodies: called only with mail that was found relevant. */
async function withText(client: ImapClientLike, mails: NewEmail[]): Promise<NewEmail[]> {
  if (mails.length === 0) return [];
  const range = mails.map((m) => m.uid).join(",");
  const structures = new Map((await imap(() => client.fetchAll(range, STRUCTURE_QUERY, { uid: true }))).map((m) => [m.uid, m]));
  const out: NewEmail[] = [];
  for (const mail of mails.sort((a, b) => a.uid! - b.uid!)) {
    const structure = structures.get(mail.uid!);
    out.push({ ...mail, text: structure ? await readText(client, structure) : "" });
  }
  return out;
}

/** Result of the last `testAndRecord`, with its time (mail_sync keeps only the last success). */
export const MAIL_TEST_KV_KEY = "mail_test";

export interface StoredMailTest {
  ok: boolean;
  at: string;
}

/** testConnection + the result in mail_sync, for `jat mail test` and the dashboard. */
export async function testAndRecord(
  profile: string,
  opts: MailIoOptions & { db?: Db; now?: Date } = {},
): Promise<MailTestResult> {
  const result = await testConnection(profile, opts);
  const db = opts.db ?? getDb();
  const now = opts.now ?? new Date();
  upsertMailSync(db, profile, result.ok ? { lastTestOkAt: now, lastError: null } : { lastError: result.code });
  kvSet(db, profile, MAIL_TEST_KV_KEY, { ok: result.ok, at: now.toISOString() } satisfies StoredMailTest, now);
  return result;
}
