/**
 * Errors of the application mailbox (RULES §12). Messages are written here and never copied from the IMAP
 * library or the server: those may quote the command that failed, and the LOGIN command carries the
 * password. Only a short machine code (ECONNREFUSED, AUTHENTICATIONFAILED) is passed on.
 */

/** Why the mailbox could not be read; stored in mail_sync.last_error for the dashboard. */
export const MAIL_CONNECTION_CODES = ["MAIL_NOT_CONFIGURED", "MAIL_AUTH_FAILED", "MAIL_CONNECT_FAILED"] as const;
export type MailConnectionCode = (typeof MAIL_CONNECTION_CODES)[number];

/** Turkish dashboard and preflight text. */
export const MAIL_CONNECTION_LABELS: Record<MailConnectionCode, string> = {
  MAIL_NOT_CONFIGURED: "Başvuru e-postası ayarlı değil. Dashboard > Ayarlar > Başvuru e-postası kartından adresi ve uygulama şifresini gir.",
  MAIL_AUTH_FAILED:
    "Başvuru e-postasına giriş yapılamadı. Dashboard > Ayarlar > Başvuru e-postası kartından adresi kontrol et ve uygulama şifresini yeniden gir (Gmail'de normal şifre değil, uygulama şifresi gerekir).",
  MAIL_CONNECT_FAILED:
    "Başvuru e-postası sunucusuna bağlanılamadı. İnternet bağlantısını ve Dashboard > Ayarlar > Başvuru e-postası kartındaki sunucu adresini kontrol et.",
};

export type MailErrorCode =
  | MailConnectionCode
  | "EMAIL_NOT_FOUND"
  | "APPLICATION_NOT_FOUND"
  /** The mail is already classified differently; corrections go through `mail link`. */
  | "ALREADY_CLASSIFIED"
  /** `mail link` on a mail that has no class yet: there is no transition to apply. */
  | "MAIL_NOT_CLASSIFIED"
  /** The application or the mail changed meanwhile (dashboard); nothing was written. */
  | "STALE_WRITE";

export class MailError extends Error {
  constructor(
    readonly code: MailErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "MailError";
  }
}

export function isConnectionCode(code: MailErrorCode): code is MailConnectionCode {
  return (MAIL_CONNECTION_CODES as readonly string[]).includes(code);
}

/** Server refusals of LOGIN that say nothing about the credentials (RFC 5530). */
const TEMPORARY_LOGIN_CODES = new Set(["UNAVAILABLE", "INUSE", "LIMIT", "SERVERBUG", "CONTACTADMIN"]);

function shortCode(value: unknown): string | undefined {
  return typeof value === "string" && /^[A-Za-z][A-Za-z0-9_-]{1,49}$/.test(value) ? value : undefined;
}

/** Any failure of the IMAP client → MAIL_AUTH_FAILED or MAIL_CONNECT_FAILED, without its message. */
export function toMailError(err: unknown): MailError {
  if (err instanceof MailError) return err;
  const e = (typeof err === "object" && err !== null ? err : {}) as {
    code?: unknown;
    authenticationFailed?: unknown;
    serverResponseCode?: unknown;
  };
  const serverCode = shortCode(e.serverResponseCode);
  const authFailed = e.authenticationFailed === true && !(serverCode && TEMPORARY_LOGIN_CODES.has(serverCode.toUpperCase()));
  const reason = serverCode ?? shortCode(e.code);
  const suffix = reason ? ` (${reason})` : "";
  const details = reason ? { reason } : undefined;
  return authFailed
    ? new MailError("MAIL_AUTH_FAILED", `the IMAP server refused the login${suffix}`, details)
    : new MailError("MAIL_CONNECT_FAILED", `the mailbox could not be read${suffix}`, details);
}
