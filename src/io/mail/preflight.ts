import type { PreflightCheckResult, PreflightContext, PreflightIssue } from "@/core/profile/preflight";
import { ENV_FILE, readMailAccount } from "@/io/mail/env";
import { MAIL_CONNECTION_LABELS } from "@/io/mail/errors";
import { type MailIoOptions, type MailTestResult, testConnection } from "@/io/mail/imap";

const KEY_LABELS: Record<string, string> = {
  JAT_IMAP_HOST: "sunucu",
  JAT_IMAP_PORT: "port",
  JAT_IMAP_USER: "adres",
  JAT_IMAP_PASSWORD: "uygulama şifresi",
};

/** The preflight problem of a failed connection test. */
export function mailProblem(result: Extract<MailTestResult, { ok: false }>): PreflightIssue {
  const keys = result.details?.keys;
  const reason = result.details?.reason;
  const hint = Array.isArray(keys)
    ? ` Eksik veya hatalı: ${keys.map((k) => KEY_LABELS[String(k)] ?? String(k)).join(", ")}.`
    : typeof reason === "string"
      ? ` (${reason})`
      : "";
  return { code: result.code, file: ENV_FILE, path: "", message_tr: `${MAIL_CONNECTION_LABELS[result.code]}${hint}` };
}

/**
 * Preflight check "mail" (RULES §2.1): logs in to the application mailbox on every run. Problem
 * codes: MAIL_NOT_CONFIGURED, MAIL_AUTH_FAILED, MAIL_CONNECT_FAILED. Warning: MAIL_ADDRESS_MISMATCH,
 * when applications go out with another address than the mailbox that is read.
 */
export function makeMailPreflightCheck(opts: MailIoOptions = {}) {
  return async (ctx: PreflightContext): Promise<PreflightCheckResult> => {
    const result = await testConnection(ctx.profile, opts);
    if (!result.ok) return { problems: [mailProblem(result)] };
    const address = ctx.data?.profile.email.trim().toLowerCase();
    const mailbox = readMailAccount(ctx.profile)?.user.toLowerCase();
    if (!address || !mailbox || address === mailbox) return { problems: [] };
    const message_tr = `Başvurularda ${address} kullanılıyor ama okunan kutu ${mailbox}. Cevapları görebilmek için Dashboard > Ayarlar > Başvuru e-postası kartından adresi yeniden kaydet.`;
    return { problems: [], warnings: [{ code: "MAIL_ADDRESS_MISMATCH", file: ENV_FILE, path: "", message_tr }] };
  };
}

export const mailPreflightCheck = makeMailPreflightCheck();
