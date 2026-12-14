import type { MailClass } from "@/io/db/status-values";
import {
  buildSet,
  insertedId,
  iso,
  isoOrNull,
  num,
  numOrNull,
  str,
  strOrNull,
  tx,
  type Db,
  type Row,
} from "./shared";

export interface Email {
  id: number;
  profile: string;
  uid: number | null;
  uidvalidity: number | null;
  messageId: string;
  fromAddr: string | null;
  fromDomain: string | null;
  subject: string | null;
  receivedAt: string;
  text: string | null;
  class: MailClass | null;
  confidence: number | null;
  applicationId: number | null;
  processedAt: string | null;
  note: string | null;
}

export interface NewEmail {
  profile: string;
  uid?: number | null;
  uidvalidity?: number | null;
  /** Message-ID header; the sync must synthesise a stable one when the header is missing. */
  messageId: string;
  fromAddr?: string | null;
  fromDomain?: string | null;
  subject?: string | null;
  receivedAt: Date;
  text?: string | null;
}

export interface MailSync {
  profile: string;
  uidvalidity: number | null;
  lastUid: number | null;
  lastSyncedAt: string | null;
  lastTestOkAt: string | null;
  lastError: string | null;
}

export interface MailSyncPatch {
  uidvalidity?: number | null;
  lastUid?: number | null;
  lastSyncedAt?: Date | null;
  lastTestOkAt?: Date | null;
  lastError?: string | null;
}

function toEmail(row: Row): Email {
  return {
    id: num(row, "id"),
    profile: str(row, "profile"),
    uid: numOrNull(row, "uid"),
    uidvalidity: numOrNull(row, "uidvalidity"),
    messageId: str(row, "message_id"),
    fromAddr: strOrNull(row, "from_addr"),
    fromDomain: strOrNull(row, "from_domain"),
    subject: strOrNull(row, "subject"),
    receivedAt: str(row, "received_at"),
    text: strOrNull(row, "text"),
    class: strOrNull(row, "class") as MailClass | null,
    confidence: numOrNull(row, "confidence"),
    applicationId: numOrNull(row, "application_id"),
    processedAt: strOrNull(row, "processed_at"),
    note: strOrNull(row, "note"),
  };
}

function toMailSync(row: Row): MailSync {
  return {
    profile: str(row, "profile"),
    uidvalidity: numOrNull(row, "uidvalidity"),
    lastUid: numOrNull(row, "last_uid"),
    lastSyncedAt: strOrNull(row, "last_synced_at"),
    lastTestOkAt: strOrNull(row, "last_test_ok_at"),
    lastError: strOrNull(row, "last_error"),
  };
}

const INSERT_EMAIL = `INSERT INTO emails (profile, uid, uidvalidity, message_id, from_addr, from_domain, subject, received_at, text)
  VALUES (:profile, :uid, :uidvalidity, :message_id, :from_addr, :from_domain, :subject, :received_at, :text)`;

function emailParams(e: NewEmail) {
  return {
    profile: e.profile,
    uid: e.uid ?? null,
    uidvalidity: e.uidvalidity ?? null,
    message_id: e.messageId,
    from_addr: e.fromAddr ?? null,
    from_domain: e.fromDomain ?? null,
    subject: e.subject ?? null,
    received_at: iso(e.receivedAt),
    text: e.text ?? null,
  };
}

/** Inserts one mail. Throws a UNIQUE violation on a duplicate (profile, message_id). */
export function insertEmail(db: Db, email: NewEmail): Email {
  const result = db.prepare(INSERT_EMAIL).run(emailParams(email));
  return getEmail(db, email.profile, insertedId(result))!;
}

export function getEmail(db: Db, profile: string, id: number): Email | undefined {
  const row = db.prepare("SELECT * FROM emails WHERE profile = ? AND id = ?").get(profile, id);
  return row ? toEmail(row) : undefined;
}

export function getEmailByMessageId(db: Db, profile: string, messageId: string): Email | undefined {
  const row = db.prepare("SELECT * FROM emails WHERE profile = ? AND message_id = ?").get(profile, messageId);
  return row ? toEmail(row) : undefined;
}

export interface ListEmailsOptions {
  /** false → waiting for classification (`mail pending`); true → classified. */
  processed?: boolean;
  /** Only classified mails with no application (the "eşleşmeyen mailler" list). */
  unmatched?: boolean;
  applicationId?: number;
  limit?: number;
}

/** Oldest first for unprocessed mail (classification order), newest first otherwise. */
export function listEmails(db: Db, profile: string, opts: ListEmailsOptions = {}): Email[] {
  let sql = "SELECT * FROM emails WHERE profile = :profile";
  const params: Record<string, string | number> = { profile };
  if (opts.processed === false) sql += " AND processed_at IS NULL";
  if (opts.processed === true) sql += " AND processed_at IS NOT NULL";
  if (opts.unmatched) sql += " AND processed_at IS NOT NULL AND application_id IS NULL";
  if (opts.applicationId !== undefined) {
    sql += " AND application_id = :application_id";
    params.application_id = opts.applicationId;
  }
  sql += opts.processed === false ? " ORDER BY received_at, id" : " ORDER BY received_at DESC, id DESC";
  sql += " LIMIT :limit";
  params.limit = opts.limit ?? -1;
  return db.prepare(sql).all(params).map(toEmail);
}

export interface EmailClassification {
  class: MailClass;
  confidence: number;
  /** null when no application could be matched with confidence. */
  applicationId: number | null;
  note?: string | null;
  now?: Date;
}

/** Stores the agent's classification and marks the mail processed. */
export function classifyEmail(db: Db, profile: string, id: number, c: EmailClassification): Email {
  const res = db
    .prepare(
      `UPDATE emails SET class = :class, confidence = :confidence, application_id = :application_id,
         note = :note, processed_at = :processed_at
       WHERE profile = :profile AND id = :id`,
    )
    .run({
      class: c.class,
      confidence: c.confidence,
      application_id: c.applicationId,
      note: c.note ?? null,
      processed_at: iso(c.now),
      profile,
      id,
    });
  if (Number(res.changes) === 0) throw new Error(`Email ${id} not found for profile ${profile}`);
  return getEmail(db, profile, id)!;
}

/** Manual link from the dashboard (or unlink with null). */
export function linkEmail(db: Db, profile: string, id: number, applicationId: number | null): Email {
  const res = db
    .prepare("UPDATE emails SET application_id = :application_id WHERE profile = :profile AND id = :id")
    .run({ application_id: applicationId, profile, id });
  if (Number(res.changes) === 0) throw new Error(`Email ${id} not found for profile ${profile}`);
  return getEmail(db, profile, id)!;
}

export function getMailSync(db: Db, profile: string): MailSync | undefined {
  const row = db.prepare("SELECT * FROM mail_sync WHERE profile = ?").get(profile);
  return row ? toMailSync(row) : undefined;
}

/** Creates or updates the profile's sync row; only the fields given are written. */
export function upsertMailSync(db: Db, profile: string, patch: MailSyncPatch): MailSync {
  const { params } = buildSet({
    uidvalidity: patch.uidvalidity,
    last_uid: patch.lastUid,
    last_synced_at: patch.lastSyncedAt === undefined ? undefined : isoOrNull(patch.lastSyncedAt),
    last_test_ok_at: patch.lastTestOkAt === undefined ? undefined : isoOrNull(patch.lastTestOkAt),
    last_error: patch.lastError,
  });
  const cols = Object.keys(params);
  if (cols.length === 0) {
    db.prepare("INSERT INTO mail_sync (profile) VALUES (?) ON CONFLICT (profile) DO NOTHING").run(profile);
  } else {
    db.prepare(
      `INSERT INTO mail_sync (profile, ${cols.join(", ")}) VALUES (:profile, ${cols.map((c) => `:${c}`).join(", ")})
       ON CONFLICT (profile) DO UPDATE SET ${cols.map((c) => `${c} = excluded.${c}`).join(", ")}`,
    ).run({ ...params, profile });
  }
  return getMailSync(db, profile)!;
}

export interface SyncBatch {
  emails: NewEmail[];
  uidvalidity: number;
  lastUid: number;
  now?: Date;
}

/**
 * Stores fetched mails and advances the cursor in one transaction, so a crash never moves the
 * cursor past mail that was not saved. Mails already stored (same message_id) are skipped.
 */
export function saveSyncedEmails(db: Db, profile: string, batch: SyncBatch): { inserted: Email[]; skipped: number } {
  return tx(db, () => {
    const insert = db.prepare(`${INSERT_EMAIL} ON CONFLICT (profile, message_id) DO NOTHING`);
    const inserted: Email[] = [];
    let skipped = 0;
    for (const email of batch.emails) {
      if (email.profile !== profile) throw new Error(`Email for ${email.profile} in a sync batch of ${profile}`);
      const res = insert.run(emailParams(email));
      if (Number(res.changes) === 0) skipped++;
      else inserted.push(getEmail(db, profile, insertedId(res))!);
    }
    upsertMailSync(db, profile, {
      uidvalidity: batch.uidvalidity,
      lastUid: batch.lastUid,
      lastSyncedAt: batch.now ?? new Date(),
      lastError: null,
    });
    return { inserted, skipped };
  });
}
