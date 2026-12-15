import { createHash } from "node:crypto";
import { mailRelevance, RELEVANCE_VERSION } from "@/core/mail/relevance";
import { type Db, kvGet, kvSet, type NewEmail, num, str, strOrNull, tx } from "@/io/db/repo";
import { type MailApplication, matchableApplications } from "@/io/mail/applications";
import type { MailConfig } from "@/io/mail/env";

/**
 * What the last complete sync looked for. The cursor (mail_sync.last_uid) passes mail that was not
 * about any application known then, without a trace of it. When an application turns up later, its
 * mail may lie behind the cursor, so the sync looks through the envelopes since that application
 * once more. Only ids and hashes are stored.
 */

export const SCAN_KV_KEY = "mail_scan";
export const CLEANUP_KV_KEY = "mail_cleanup";

export interface ScanState {
  version: number;
  /** Which mailbox the cursor belongs to: UIDs of another account mean nothing. */
  account: string;
  /** application_id → hash of what its mail is recognised by. */
  apps: Record<string, string>;
}

function hash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);
}

export function accountKey(config: Pick<MailConfig, "host" | "user">): string {
  return hash([config.host.toLowerCase(), config.user.toLowerCase()]);
}

export function scanState(account: string, apps: readonly MailApplication[]): ScanState {
  const entries = apps.map(({ applicationId, relevance: { company, title, applyUrl, since, ats } }) => [
    String(applicationId),
    hash([company, title, applyUrl, since, ats]),
  ]);
  return { version: RELEVANCE_VERSION, account, apps: Object.fromEntries(entries) as Record<string, string> };
}

export function loadScan(db: Db, profile: string): ScanState | undefined {
  return kvGet<ScanState>(db, profile, SCAN_KV_KEY)?.value;
}

export function saveScan(db: Db, profile: string, state: ScanState, now: Date): void {
  kvSet(db, profile, SCAN_KV_KEY, state, now);
}

/** Applications the mail behind the cursor was not checked for yet. */
export function unscannedApps(apps: readonly MailApplication[], now: ScanState, before: ScanState | undefined): MailApplication[] {
  if (before?.version !== now.version) return [...apps];
  return apps.filter(({ applicationId }) => before.apps[applicationId] !== now.apps[applicationId]);
}

export function isRelevant(mail: Pick<NewEmail, "fromAddr" | "fromDomain" | "subject" | "receivedAt">, apps: readonly MailApplication[]): boolean {
  const envelope = {
    from: mail.fromAddr ?? null,
    fromDomain: mail.fromDomain ?? null,
    subject: mail.subject ?? null,
    receivedAt: mail.receivedAt.toISOString(),
  };
  return mailRelevance(envelope, apps.map((a) => a.relevance)) !== null;
}

/**
 * Once per database: before the filter existed every mail of the inbox was stored. Removes those
 * that are about no application. Mail that is linked to one, or moved one, always stays. A removed
 * mail is not lost: it is still in the mailbox, and a later sync finds it if it becomes relevant.
 */
export function removeIrrelevantMail(db: Db, profile: string, now: Date): number {
  if (kvGet(db, profile, CLEANUP_KV_KEY)) return 0;
  // Overwrite the deleted text in the file instead of only unlinking it.
  db.exec("PRAGMA secure_delete = ON");
  const removed = tx(db, () => {
    const apps = matchableApplications(db, profile);
    const rows = db
      .prepare(
        `SELECT id, from_addr, from_domain, subject, received_at FROM emails
         WHERE profile = ? AND application_id IS NULL AND id NOT IN (SELECT email_id FROM status_events WHERE email_id IS NOT NULL)`,
      )
      .all(profile)
      .filter((r) => {
        const mail = {
          fromAddr: strOrNull(r, "from_addr"),
          fromDomain: strOrNull(r, "from_domain"),
          subject: strOrNull(r, "subject"),
          receivedAt: new Date(str(r, "received_at")),
        };
        return !isRelevant(mail, apps);
      });
    const remove = db.prepare("DELETE FROM emails WHERE profile = ? AND id = ?");
    for (const r of rows) remove.run(profile, num(r, "id"));
    kvSet(db, profile, CLEANUP_KV_KEY, { removed: rows.length }, now);
    return rows.length;
  });
  // The write-ahead log still holds the old pages until it is emptied.
  if (removed > 0) db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  return removed;
}
