import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { parseLimit } from "@/cli/commands/mail";
import type { PreflightIssue } from "@/core/profile/preflight";
import { getApplication, getMailSync, listEmails } from "@/io/db/repo";
import { type TempDb, openTempDb } from "@/io/db/repo/test-db";
import { seedApplication, seedEmail, TEST_PASSWORD, writeEnv } from "@/io/mail/testing";
import { type TempProfiles, useTempProfiles } from "@/io/profile/testing";

/**
 * The real CLI with the real IMAP library against a small scripted IMAP server on 127.0.0.1 (TLS
 * with a throwaway certificate). It records the commands that cross the wire, which is the proof for
 * "read-only": EXAMINE, BODY.PEEK and nothing that writes.
 */

const P = "example";
/** Ten CLI starts in one test; parallel arms can make each of them take seconds. */
const SLOW = 120_000;

// --- certificate ---------------------------------------------------------------------------------
let certDir: string;
let hasCert = false;
beforeAll(() => {
  certDir = mkdtempSync(path.join(os.tmpdir(), "jat-imap-cert-"));
  const r = spawnSync(
    "openssl",
    ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost",
      "-keyout", path.join(certDir, "key.pem"), "-out", path.join(certDir, "cert.pem")],
    { encoding: "utf8" },
  );
  hasCert = r.status === 0;
  if (!hasCert) console.warn("[mail cli tests] openssl is not available: server tests are skipped");
});
afterAll(() => rmSync(certDir, { recursive: true, force: true }));

// --- server --------------------------------------------------------------------------------------
const PLAIN = "Merhaba Enes,\r\n\r\nBa=C5=9Fvurunuz al=C4=B1nd=C4=B1.\r\n"; // quoted-printable, UTF-8
const HTML = Buffer.from("<html><body><p>We are <b>sorry</b>.</p></body></html>").toString("base64");

interface WireMail {
  uid: number;
  subject: string;
  type: "plain" | "html";
  body: string;
  /** IMAP address list; default: the company. */
  from?: string;
}
const MAILS: WireMail[] = [
  { uid: 10, subject: "Aksam yemegi", type: "plain", body: "private\r\n", from: '(("Zeynep" NIL "zeynep" "gmail.com"))' },
  { uid: 11, subject: "=?UTF-8?Q?Ba=C5=9Fvurunuz?=", type: "plain", body: PLAIN },
  { uid: 12, subject: "Acme: update", type: "html", body: HTML },
];
const encodingOf = (m: WireMail) => (m.type === "plain" ? "quoted-printable" : "base64");

/** One FETCH answer with exactly the items that were asked for. */
function fetchLine(m: WireMail, seq: number, items: string): string {
  const out = [`UID ${m.uid}`];
  if (/ENVELOPE/i.test(items)) {
    const addr = m.from ?? '(("Acme HR" NIL "no-reply" "acme.test"))';
    out.push(`ENVELOPE ("Thu, 10 Dec 2026 09:00:00 +0000" "${m.subject}" ${addr} ${addr} ${addr} NIL NIL NIL NIL "<w${m.uid}@acme.test>")`);
  }
  if (/BODYSTRUCTURE/i.test(items)) {
    out.push(`BODYSTRUCTURE ("text" "${m.type}" ("charset" "utf-8") NIL NIL "${encodingOf(m)}" ${m.body.length} 3 NIL NIL NIL NIL)`);
  }
  if (/INTERNALDATE/i.test(items)) out.push('INTERNALDATE "10-Dec-2026 09:00:00 +0000"');
  if (/RFC822\.SIZE/i.test(items)) out.push(`RFC822.SIZE ${m.body.length + 200}`);
  if (/FLAGS/i.test(items)) out.push("FLAGS ()");
  for (const [, section, partial] of items.matchAll(/BODY\.PEEK\[([^\]]*)\](?:<(\d+)\.\d+>)?/gi)) {
    const header = `Content-Type: text/${m.type}; charset=utf-8\r\nContent-Transfer-Encoding: ${encodingOf(m)}\r\n\r\n`;
    const full = /HEADER|MIME/i.test(section!) ? header : m.body;
    const data = full.slice(Number(partial ?? 0));
    out.push(`BODY[${section}]${partial ? `<${partial}>` : ""} {${data.length}}\r\n${data}`);
  }
  return `* ${seq} FETCH (${out.join(" ")})`;
}

interface Server {
  port: number;
  /** Every command line, without the tag; the credentials are cut. */
  commands: string[];
  stop(): Promise<void>;
}

function startServer(opts: { refuseLogin?: boolean } = {}): Promise<Server> {
  const commands: string[] = [];
  const server = tls.createServer(
    { key: readFileSync(path.join(certDir, "key.pem")), cert: readFileSync(path.join(certDir, "cert.pem")) },
    (socket) => {
      socket.on("error", () => {});
      const send = (...lines: string[]) => socket.write(lines.map((l) => `${l}\r\n`).join(""));
      let buffer = "";
      send("* OK [CAPABILITY IMAP4rev1] ready");
      socket.on("data", (d) => {
        buffer += d.toString("latin1");
        for (let nl = buffer.indexOf("\r\n"); nl !== -1; nl = buffer.indexOf("\r\n")) {
          const line = buffer.slice(0, nl);
          buffer = buffer.slice(nl + 2);
          const [, tag, name, rest] = /^(\S+) (UID \S+|\S+) ?(.*)$/.exec(line) ?? [];
          if (!tag || !name) continue;
          const cmd = name.toUpperCase();
          commands.push(cmd === "LOGIN" ? "LOGIN" : `${cmd} ${rest}`.trim());
          const ok = (text = "done") => send(`${tag} OK ${text}`);
          switch (cmd) {
            case "CAPABILITY":
              send("* CAPABILITY IMAP4rev1");
              ok();
              break;
            case "LOGIN":
              // a hostile or careless server that repeats the credentials
              if (opts.refuseLogin) send(`${tag} NO [AUTHENTICATIONFAILED] Invalid credentials: ${rest}`);
              else ok();
              break;
            case "LIST":
              send('* LIST (\\HasNoChildren) "/" "INBOX"');
              ok();
              break;
            case "EXAMINE":
              send(`* ${MAILS.length} EXISTS`, "* OK [UIDVALIDITY 42] ok", "* OK [UIDNEXT 13] ok", "* FLAGS (\\Seen)");
              ok("[READ-ONLY] done");
              break;
            case "UID SEARCH":
              send(`* SEARCH ${MAILS.map((m) => m.uid).join(" ")}`);
              ok();
              break;
            case "UID FETCH": {
              const set = rest!.split(" ")[0]!;
              const [from, to] = set.includes(":") ? set.split(":").map(Number) : [];
              const wanted = (uid: number) => (from !== undefined ? uid >= from && uid <= to! : set.split(",").map(Number).includes(uid));
              MAILS.forEach((m, i) => wanted(m.uid) && send(fetchLine(m, i + 1, rest!)));
              ok();
              break;
            }
            case "LOGOUT":
              send("* BYE");
              ok();
              socket.end();
              break;
            default:
              send(`${tag} BAD unknown command`);
          }
        }
      });
    },
  );
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () =>
      resolve({
        port: (server.address() as AddressInfo).port,
        commands,
        stop: () => new Promise((done) => server.close(() => done())),
      }),
    );
  });
}

// --- CLI ------------------------------------------------------------------------------------------
let tmp: TempProfiles;
let t: TempDb;
let server: Server | undefined;
beforeEach(() => {
  t = openTempDb();
  tmp = useTempProfiles([P]);
});
afterEach(async () => {
  await server?.stop();
  server = undefined;
  tmp.cleanup();
  t.cleanup();
});

interface Run {
  status: number | null;
  json: unknown;
}

/** Runs the CLI; the password must not be in stdout or stderr, whatever happens. */
function jat(...args: string[]): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(path.resolve("node_modules/.bin/tsx"), [path.resolve("src/cli/index.ts"), ...args], {
      env: { ...process.env, NODE_EXTRA_CA_CERTS: path.join(certDir, "cert.pem") },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d: Buffer) => (stdout += d.toString("utf8")));
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString("utf8")));
    child.on("error", reject);
    child.on("close", (status) => {
      try {
        expect(stdout + stderr).not.toContain(TEST_PASSWORD);
        expect(stdout + stderr).not.toContain(Buffer.from(TEST_PASSWORD).toString("base64"));
        expect(stderr).toBe("");
        expect(stdout.trim().split("\n")).toHaveLength(1);
        resolve({ status, json: JSON.parse(stdout) as unknown });
      } catch (err) {
        reject(err as Error);
      }
    });
  });
}

const useServer = async (opts?: { refuseLogin?: boolean }) => {
  server = await startServer(opts);
  writeEnv(tmp.dir(), { JAT_IMAP_HOST: "localhost", JAT_IMAP_PORT: String(server.port) });
  return server;
};

describe("jat mail with a server", () => {
  it("test → sync → pending → show → classify → link", async (ctx) => {
    if (!hasCert) return ctx.skip();
    const srv = await useServer();
    const { app } = seedApplication(t.db, P, { company: "Acme", title: "Backend Engineer", status: "applied" });

    expect(await jat("mail", "test", P)).toEqual({ status: 0, json: { ok: true } });
    expect(getMailSync(t.db, P)?.lastTestOkAt).not.toBeNull();
    expect(await jat("mail", "sync", P)).toEqual({ status: 0, json: { new: 2, ignored: 1, last_synced_at: expect.any(String) } });
    expect(await jat("mail", "sync", P)).toMatchObject({ status: 0, json: { new: 0 } });

    // the wire: only reading commands, the folder opened with EXAMINE, bodies peeked
    const names = new Set(srv.commands.map((c) => (c.startsWith("UID ") ? c.split(" ").slice(0, 2).join(" ") : c.split(" ")[0])));
    const reading = ["CAPABILITY", "LOGIN", "LIST", "LSUB", "EXAMINE", "UID SEARCH", "UID FETCH", "LOGOUT", "ID", "NAMESPACE", "ENABLE", "NOOP"];
    expect([...names].filter((n) => !reading.includes(n!))).toEqual([]);
    expect(names).toContain("EXAMINE");
    const fetches = srv.commands.filter((c) => c.startsWith("UID FETCH"));
    // the private mail: its envelope was read, its structure and body were not
    const uidsOf = (c: string) => c.split(" ")[2]!.split(",");
    const covers10 = fetches.filter((c) => uidsOf(c).some((r) => r === "10" || /^\d+:/.test(r) && Number(r.split(":")[0]) <= 10));
    expect(covers10).toHaveLength(1);
    expect(covers10[0]).not.toMatch(/BODY/i);
    expect(fetches.some((c) => c.includes("BODY.PEEK["))).toBe(true);
    expect(fetches.filter((c) => /BODY\[|RFC822(?!\.SIZE)/i.test(c))).toEqual([]);

    const pending = (await jat("mail", "pending", P)).json as { email_id: number; candidates: unknown[] }[];
    expect(pending).toMatchObject([
      { from: "Acme HR <no-reply@acme.test>", subject: "Başvurunuz", snippet: "Merhaba Enes, Başvurunuz alındı.", candidates: [{ application_id: app.id }] },
      { subject: "Acme: update", snippet: "We are sorry.", candidates: [{ application_id: app.id }] },
    ]);
    const [first, second] = pending.map((m) => String(m.email_id)) as [string, string];
    expect(await jat("mail", "show", P, "--email", first)).toMatchObject({ json: { class: null, text: "Merhaba Enes,\n\nBaşvurunuz alındı." } });

    expect(await jat("mail", "classify", P, "--email", first, "--class", "received", "--app", String(app.id), "--confidence", "high")).toMatchObject({
      status: 0,
      json: { status_before: "applied", status_after: "applied", note: "RECEIPT_CONFIRMED" },
    });
    expect(await jat("mail", "classify", P, "--email", second, "--class", "rejected", "--confidence", "low")).toMatchObject({
      status: 0,
      json: { application_id: null, status_after: null },
    });
    expect(await jat("mail", "link", P, "--email", second, "--app", String(app.id))).toMatchObject({
      status: 0,
      json: { status_after: "rejected", blacklisted: true },
    });
    expect(getApplication(t.db, P, app.id)!.status).toBe("rejected");
    expect((await jat("mail", "pending", P)).json).toEqual([]);
  }, SLOW);

  it("a refused login: MAIL_AUTH_FAILED on test, sync and preflight, password never printed", async (ctx) => {
    if (!hasCert) return ctx.skip();
    await useServer({ refuseLogin: true });
    for (const cmd of ["test", "sync"]) {
      expect(await jat("mail", cmd, P)).toMatchObject({ status: 2, json: { code: "MAIL_AUTH_FAILED", reason: "AUTHENTICATIONFAILED" } });
    }
    const r = await jat("preflight", P, "--skip", "cv");
    expect(mailCodes(r)).toEqual(["MAIL_AUTH_FAILED"]);
    expect(getMailSync(t.db, P)).toMatchObject({ lastSyncedAt: null, lastError: "MAIL_AUTH_FAILED" });
  }, SLOW);
});

const mailCodes = (r: Run) => (r.json as { problems: PreflightIssue[] }).problems.filter((p) => p.file === ".env").map((p) => p.code);

describe("jat mail without a server", () => {
  it("nothing listening → MAIL_CONNECT_FAILED", async () => {
    writeEnv(tmp.dir(), { JAT_IMAP_HOST: "127.0.0.1", JAT_IMAP_PORT: "1" });
    for (const cmd of ["test", "sync"]) {
      expect(await jat("mail", cmd, P)).toMatchObject({ status: 2, json: { code: "MAIL_CONNECT_FAILED", reason: "ECONNREFUSED" } });
    }
  }, SLOW);

  it("no .env → MAIL_NOT_CONFIGURED; preflight reports it and --skip mail leaves it out", async () => {
    expect(await jat("mail", "sync", P)).toMatchObject({ status: 2, json: { code: "MAIL_NOT_CONFIGURED" } });
    expect(await jat("mail", "test", P)).toMatchObject({ status: 2, json: { code: "MAIL_NOT_CONFIGURED" } });
    const red = await jat("preflight", P, "--skip", "cv");
    expect(red).toMatchObject({ status: 2, json: { checks: ["fields", "mail"], skipped: ["cv"] } });
    expect(mailCodes(red)).toEqual(["MAIL_NOT_CONFIGURED"]);
    const skipped = await jat("preflight", P, "--skip", "cv,mail");
    expect(skipped).toMatchObject({ json: { checks: ["fields"], skipped: ["cv", "mail"] } });
    expect(mailCodes(skipped)).toEqual([]);
  }, SLOW);

  it("bad input exits 2 and changes nothing", async () => {
    const email = seedEmail(t.db, P);
    const id = String(email.id);
    expect(await jat("mail", "sync", "nobody")).toMatchObject({ status: 2, json: { code: "PROFILE_NOT_FOUND" } });
    expect(await jat("mail", "sync", P, "--since", "yesterday")).toMatchObject({ status: 2, json: { code: "INVALID_VALUE" } });
    expect(await jat("mail", "show", P, "--email", "x")).toMatchObject({ status: 2, json: { code: "INVALID_ID" } });
    expect(await jat("mail", "classify", P, "--email", id, "--class", "spam", "--confidence", "high")).toMatchObject({ status: 2, json: { code: "USAGE" } });
    expect(await jat("mail", "classify", P, "--email", id, "--class", "other")).toMatchObject({ status: 2, json: { code: "USAGE" } });
    expect(await jat("mail", "classify", P, "--email", "999", "--class", "other", "--confidence", "high")).toMatchObject({
      status: 2,
      json: { code: "EMAIL_NOT_FOUND" },
    });
    expect(listEmails(t.db, P, { processed: false })).toHaveLength(1);
    expect(() => parseLimit("0")).toThrow(/--limit/);
    expect(parseLimit("20")).toBe(20);
  }, SLOW);
});
