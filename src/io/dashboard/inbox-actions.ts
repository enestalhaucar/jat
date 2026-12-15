import { TRANSITION_NOTE_LABELS } from "@/core/status";
import { APPLICATION_STATUS_LABELS } from "@/core/status-values";
import type { ActionOutcome } from "@/io/dashboard/application-actions";
import { getDb } from "@/io/db/client";
import type { Db } from "@/io/db/repo";
import { syncMailbox, type ImapClientFactory } from "@/io/mail/imap";
import { linkMail } from "@/io/mail/classify";
import { MAIL_CONNECTION_LABELS, MailError, isConnectionCode, type MailErrorCode } from "@/io/mail/errors";

/**
 * Inbox writes of the dashboard: the owner's manual link (RULES §12.3, applies the mail's stored
 * class) and "Mailleri çek" (sync only; the agent classifies). Error text is Turkish and built from
 * error codes only: nothing the IMAP library or the server said, no .env value.
 */

const MAIL_ERROR_LABELS: Record<Exclude<MailErrorCode, keyof typeof MAIL_CONNECTION_LABELS>, string> = {
  EMAIL_NOT_FOUND: "Mail bulunamadı.",
  APPLICATION_NOT_FOUND: "Başvuru bulunamadı.",
  ALREADY_CLASSIFIED: "Bu mail zaten farklı sınıflanmış.",
  MAIL_NOT_CLASSIFIED: "Mail henüz sınıflanmadı; önce Claude ile sınıflanmalı (/jat-mail <profil>).",
  STALE_WRITE: "Başvuru veya mail bu arada değişti, sayfayı yenileyip tekrar dene.",
};

export function mailErrorText(err: unknown): string {
  if (err instanceof MailError) {
    return isConnectionCode(err.code) ? MAIL_CONNECTION_LABELS[err.code] : MAIL_ERROR_LABELS[err.code];
  }
  return "Beklenmeyen bir hata oluştu; terminalde pnpm -s jat doctor çalıştırıp tekrar dene.";
}

export interface LinkOptions {
  db?: Db;
  now?: Date;
}

export interface LinkResult {
  outcome: ActionOutcome;
  before: string | null;
  after: string | null;
}

/** "başvuruldu → mülakat" for the flash message; shows both sides even when nothing moved. */
export async function linkMailByOwner(profile: string, emailId: number, applicationId: number, opts: LinkOptions = {}): Promise<LinkResult> {
  try {
    const out = await linkMail(profile, { emailId, applicationId }, { ...(opts.db ? { db: opts.db } : {}), ...(opts.now ? { now: opts.now } : {}) });
    const before = out.status_before ? APPLICATION_STATUS_LABELS[out.status_before] : null;
    const after = out.status_after ? APPLICATION_STATUS_LABELS[out.status_after] : null;
    let message: string;
    if (out.already_done) message = "Mail zaten bu başvuruya bağlı.";
    else if (before && after && before !== after) message = `Mail bağlandı. Başvurunun durumu: ${before} → ${after}.`;
    else message = `Mail bağlandı. Başvurunun durumu değişmedi${after ? ` (${after})` : ""}.`;
    if (out.note) message += ` ${TRANSITION_NOTE_LABELS[out.note]}.`;
    if (out.blacklisted) message += " İlan kara listeye eklendi.";
    if (out.moved_from !== undefined) {
      message += ` Mailin önceki başvurusunun (#${out.moved_from}) durumu geri alınmadı; yanlışsa başvuru sayfasından düzelt.`;
    }
    return { outcome: { ok: true, message }, before, after };
  } catch (err) {
    return { outcome: { ok: false, error: mailErrorText(err) }, before: null, after: null };
  }
}

export interface SyncNowOptions {
  db?: Db;
  now?: Date;
  createClient?: ImapClientFactory;
}

/** Fetches new mail and stores it; no classification. */
export async function syncNow(profile: string, opts: SyncNowOptions = {}): Promise<ActionOutcome> {
  try {
    const res = await syncMailbox(profile, {
      db: opts.db ?? getDb(),
      ...(opts.now ? { now: opts.now } : {}),
      ...(opts.createClient ? { createClient: opts.createClient } : {}),
    });
    return {
      ok: true,
      message:
        res.new === 0
          ? "Başvurularla ilgili yeni mail yok."
          : `${res.new} yeni mail çekildi. Sınıflaması için Claude Code'da /jat-mail ${profile} çalıştır.`,
    };
  } catch (err) {
    return { ok: false, error: mailErrorText(err) };
  }
}
