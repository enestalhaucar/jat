import type { PreflightCheckResult, PreflightContext } from "@/core/profile/preflight";
import { ENV_FILE } from "@/io/mail/env";
import { MAIL_CONNECTION_LABELS } from "@/io/mail/errors";
import { type MailIoOptions, testConnection } from "@/io/mail/imap";

/**
 * Preflight check "mail" (RULES §2.1, .env row): logs in to the job mailbox on every run. Problem
 * codes: MAIL_NOT_CONFIGURED, MAIL_AUTH_FAILED, MAIL_CONNECT_FAILED.
 */
export function makeMailPreflightCheck(opts: MailIoOptions = {}) {
  return async (ctx: PreflightContext): Promise<PreflightCheckResult> => {
    const result = await testConnection(ctx.profile, opts);
    if (result.ok) return { problems: [] };
    const keys = result.details?.keys;
    const reason = result.details?.reason;
    const hint = Array.isArray(keys) ? ` Eksik veya hatalı: ${keys.join(", ")}.` : typeof reason === "string" ? ` (${reason})` : "";
    return { problems: [{ code: result.code, file: ENV_FILE, path: "", message_tr: `${MAIL_CONNECTION_LABELS[result.code]}${hint}` }] };
  };
}

export const mailPreflightCheck = makeMailPreflightCheck();
