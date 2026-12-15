// Test-only helpers: a fake IMAP client (library level) and the profile / database setup around it.
import { writeFileSync } from "node:fs";
import path from "node:path";
import { jobKeys } from "@/core/rules/dedupe";
import type { ApplicationStatus } from "@/core/status-values";
import { type Application, type Db, insertApplication, insertEmail, insertJob, type Job } from "@/io/db/repo";
import type { FetchedMessage, FetchQuery, ImapClientFactory, ImapClientLike } from "@/io/mail/imap";

/** Unique enough that finding it anywhere in an output proves a leak. */
export const TEST_PASSWORD = "zq7-Sup3rSecret-appPass";

export function writeEnv(profileDir: string, overrides: Record<string, string | null> = {}): void {
  const values: Record<string, string | null> = {
    JAT_IMAP_HOST: "imap.example.test",
    JAT_IMAP_PORT: "993",
    JAT_IMAP_USER: "owner.jobs@example.test",
    JAT_IMAP_PASSWORD: TEST_PASSWORD,
    ...overrides,
  };
  const lines = Object.entries(values).flatMap(([k, v]) => (v === null ? [] : [`${k}=${v}`]));
  writeFileSync(path.join(profileDir, ".env"), `# test\n${lines.join("\n")}\n`);
}

export interface FakeMail {
  uid: number;
  from?: { name?: string; address?: string };
  subject?: string;
  messageId?: string | null;
  date?: Date;
  plain?: string;
  html?: string;
  /** Reading the body fails although the connection is fine. */
  broken?: boolean;
}

export interface FakeMailbox {
  uidValidity: bigint;
  mails: FakeMail[];
  /** Fail a call: connect, mailboxOpen, search, fetchAll. */
  fail?: Partial<Record<"connect" | "mailboxOpen" | "search" | "fetchAll", unknown>>;
  /** fetchAll succeeds this many times before `fail.fetchAll` applies. */
  fetchesBeforeFailure?: number;
  searchResult?: false;
}

export interface FakeImap {
  factory: ImapClientFactory;
  /** Every method call in order: "mailboxOpen {…}". fetchAll names the requested fields. */
  calls: string[];
  /** Method names JAT must never use (flags, move, delete, append, …); anything not in the fake. */
  forbidden: string[];
}

/**
 * Stands in for ImapFlow. It implements only the reading calls; touching any other member (e.g.
 * messageFlagsAdd) is recorded in `forbidden` and throws.
 */
export function fakeImap(box: FakeMailbox): FakeImap {
  const calls: string[] = [];
  const forbidden: string[] = [];
  let fetches = 0;
  const failIf = (call: "connect" | "mailboxOpen" | "search" | "fetchAll") => {
    if (box.fail && call in box.fail) throw box.fail[call];
  };
  const factory: ImapClientFactory = () => {
    let open = false;
    const client: ImapClientLike & { usable: boolean } = {
      usable: false,
      on: () => undefined,
      async connect() {
        calls.push("connect");
        failIf("connect");
        client.usable = true;
      },
      async mailboxOpen(folder, options) {
        calls.push(`mailboxOpen ${folder} ${JSON.stringify(options)}`);
        failIf("mailboxOpen");
        open = true;
        return { uidValidity: box.uidValidity, uidNext: Math.max(0, ...box.mails.map((m) => m.uid)) + 1 };
      },
      async search(query, options) {
        calls.push(`search ${JSON.stringify(query)} ${JSON.stringify(options)}`);
        if (!open) throw new Error("no mailbox");
        failIf("search");
        if (box.searchResult === false) return false;
        const uids = box.mails.map((m) => m.uid).sort((a, b) => a - b);
        if ("since" in query) {
          return box.mails.filter((m) => dateOf(m).getTime() >= query.since.getTime() - 86_400_000).map((m) => m.uid);
        }
        const from = Number(query.uid.split(":")[0]);
        // like a real server, "n:*" always includes the newest mail
        return uids.filter((uid, i) => uid >= from || i === uids.length - 1);
      },
      async fetchAll(range, query) {
        calls.push(`fetchAll ${range} ${Object.keys(query).join(",")}`);
        if (fetches++ >= (box.fetchesBeforeFailure ?? 0)) failIf("fetchAll");
        const wanted = new Set(range.split(",").map(Number));
        return box.mails.filter((m) => wanted.has(m.uid)).map((m) => pick(toMessage(m), query));
      },
      async download(range, part, options) {
        calls.push(`download ${range} ${part} ${JSON.stringify(options)}`);
        const mail = box.mails.find((m) => m.uid === Number(range))!;
        if (mail.broken) throw new Error(`cannot decode, password ${TEST_PASSWORD}`);
        const body = part === "2" || mail.plain === undefined ? mail.html : mail.plain;
        return { content: (async function* () { yield Buffer.from(body ?? ""); })() };
      },
      async logout() {
        calls.push("logout");
      },
      close() {
        calls.push("close");
        client.usable = false;
      },
    };
    return new Proxy(client, {
      get(target, prop, receiver) {
        // "then" is read by await on the factory's result
        if (!(prop in target) && typeof prop === "string" && prop !== "then") {
          forbidden.push(prop);
          throw new Error(`forbidden IMAP call: ${prop}`);
        }
        return Reflect.get(target, prop, receiver) as unknown;
      },
    });
  };
  return { factory, calls, forbidden };
}

function dateOf(m: FakeMail): Date {
  return m.date ?? new Date("2026-12-10T09:00:00.000Z");
}

/** Only what was asked for, like a real server. */
function pick(m: FetchedMessage, query: FetchQuery): FetchedMessage {
  return Object.fromEntries(Object.entries(m).filter(([key]) => key in query)) as unknown as FetchedMessage;
}

function toMessage(m: FakeMail): FetchedMessage {
  const both = m.plain !== undefined && m.html !== undefined;
  return {
    uid: m.uid,
    size: 1000,
    internalDate: dateOf(m),
    envelope: {
      date: dateOf(m),
      subject: m.subject ?? `Mail ${m.uid}`,
      messageId: m.messageId === null ? undefined : (m.messageId ?? `<m${m.uid}@example.test>`),
      from: [m.from ?? { address: "jobs@acme.test" }],
    },
    bodyStructure: both
      ? { type: "multipart/alternative", childNodes: [{ type: "text/plain", part: "1" }, { type: "text/html", part: "2" }] }
      : { type: m.html !== undefined ? "text/html" : "text/plain" },
  };
}

// ---------------------------------------------------------------------------------------------
// Rows

export interface SeedApp {
  company: string;
  title: string;
  status: ApplicationStatus;
  statusReason?: string | null;
  applyUrl?: string;
  now?: Date;
}

let serial = 0;

/** A job and its application directly in `status`. */
export function seedApplication(db: Db, profile: string, spec: SeedApp): { job: Job; app: Application } {
  const url = `https://jobs.example.test/view/${++serial}`;
  const computed = jobKeys({ url, company: spec.company, title: `${spec.title}`, location: `City ${serial}` });
  if (!computed.ok) throw new Error("seed url");
  const keys = computed.keys;
  const now = spec.now ?? new Date("2026-12-01T09:00:00.000Z");
  const job = insertJob(db, {
    profile,
    sourceSite: "linkedin",
    url,
    canonicalUrl: keys.canonicalUrl,
    applyUrl: spec.applyUrl ?? null,
    company: spec.company,
    companyNorm: keys.companyNorm,
    title: spec.title,
    titleNorm: keys.titleNorm,
    location: `City ${serial}`,
    locationNorm: keys.locationNorm,
    dedupeKey: keys.dedupeKey,
    discoveredAt: now,
  });
  const app = insertApplication(db, {
    jobId: job.id,
    profile,
    status: spec.status,
    statusReason: spec.statusReason ?? null,
    by: "agent",
    now,
  });
  return { job, app };
}

export function seedEmail(db: Db, profile: string, mail: { subject?: string; from?: string; domain?: string; text?: string; at?: Date } = {}) {
  const n = ++serial;
  return insertEmail(db, {
    profile,
    messageId: `<seed-${n}@example.test>`,
    fromAddr: mail.from ?? "jobs@acme.test",
    fromDomain: mail.domain ?? "acme.test",
    subject: mail.subject ?? "Your application",
    receivedAt: mail.at ?? new Date("2026-12-10T09:00:00.000Z"),
    text: mail.text ?? "Thank you.",
  });
}
