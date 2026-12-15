import { GMAIL_HOST, imapServerFor, IMAP_TLS_PORT } from "@/core/mail/provider";
import { PREFLIGHT_KV_KEY, type PreflightIssue, type PreflightReport } from "@/core/profile/preflight";
import { isPlaceholder } from "@/core/profile/placeholders";
import { isEmailAddress } from "@/core/profile/schema";
import { loadMailSyncView } from "@/io/dashboard/inbox";
import { getDb } from "@/io/db/client";
import { type Db, getMailSync, kvDelete, kvGet, kvSet, upsertMailSync } from "@/io/db/repo";
import {
  clearLegacyPassword,
  deleteMailPassword,
  ENV_FILE,
  isHostName,
  isStorable,
  parsePort,
  readMailAccount,
  Secret,
  writeMailConfig,
} from "@/io/mail/env";
import { MailError } from "@/io/mail/errors";
import { MAIL_TEST_KV_KEY, type MailIoOptions, type StoredMailTest, testAndRecord } from "@/io/mail/imap";
import { mailProblem } from "@/io/mail/preflight";
import { setAtPath } from "@/io/profile/edit";
import { ProfileError } from "@/io/profile/errors";
import { updateProfileFile } from "@/io/profile/save";
import { readRawFiles, refreshFieldChecks } from "@/io/profile/settings-form";

/**
 * The "Başvuru e-postası" card (RULES §12.1): the owner types address and app password on the
 * dashboard. The password goes from the form into the file outside the repo and nowhere else: it is
 * in no return value, message, log or redirect, and a stored one is never sent to the browser.
 */

export interface MailCardView {
  address: string;
  host: string;
  port: string;
  hasPassword: boolean;
  status: "none" | "untested" | "connected" | "error";
  /** Turkish text of the last failure. */
  error: string | null;
  /** ISO time of the last connection test. */
  testedAt: string | null;
  /** The mailbox that is read, when applications go out with another address. */
  otherMailbox: string | null;
}

function profileEmail(profile: string): string {
  const { profile: raw } = readRawFiles(profile);
  const email = raw.status === "ok" ? (raw.value as { email?: unknown } | null)?.email : undefined;
  return typeof email === "string" && !isPlaceholder("profile.yaml", "email", email) ? email.trim() : "";
}

export function loadMailCard(db: Db, profile: string): MailCardView {
  const account = readMailAccount(profile);
  const email = profileEmail(profile);
  const sync = getMailSync(db, profile);
  const lastError = loadMailSyncView(db, profile).lastError;
  const status = !account?.hasPassword ? "none" : lastError ? "error" : sync?.lastTestOkAt || sync?.lastSyncedAt ? "connected" : "untested";
  return {
    address: email || (account?.user ?? ""),
    host: account?.host ?? "",
    port: String(account?.port ?? IMAP_TLS_PORT),
    hasPassword: account?.hasPassword ?? false,
    status,
    error: status === "error" ? lastError : null,
    testedAt: status === "none" ? null : (kvGet<StoredMailTest>(db, profile, MAIL_TEST_KV_KEY)?.value.at ?? sync?.lastTestOkAt ?? null),
    otherMailbox: account && email && account.user.toLowerCase() !== email.toLowerCase() ? account.user : null,
  };
}

// ---------------------------------------------------------------------------------------------
// Saving

export type MailField = "address" | "password" | "host" | "port";

export interface MailFormState {
  /** `saved`: the address is stored, but there is no password to test yet. */
  status: "idle" | "connected" | "saved" | "error";
  message?: string;
  errors: Partial<Record<MailField, string>>;
}

export interface MailSettingsOptions extends MailIoOptions {
  db?: Db;
  now?: Date;
}

function text(fd: FormData, name: MailField): string {
  const value = fd.get(name);
  return typeof value === "string" ? value.trim() : "";
}

function checkAddress(address: string): string | null {
  if (!isEmailAddress(address) || !isStorable(address)) return "Geçerli bir e-posta adresi yaz.";
  return isPlaceholder("profile.yaml", "email", address) ? "Bu şablondaki örnek adres, kendi adresini yaz." : null;
}

/** A wrong paste, or the owner's real Google password, must not be stored. */
function checkPassword(password: Secret, host: string): string | null {
  if (!isStorable(password.reveal())) return "Şifrede satır sonu gibi görünmeyen bir karakter var, yeniden yapıştır.";
  if (host === GMAIL_HOST && !/^[a-z]{16}$/i.test(password.reveal().replace(/\s/g, ""))) {
    return "Gmail uygulama şifresi 16 harftir. Normal Google şifreni buraya yazma, aşağıdaki adımlarla uygulama şifresi oluştur.";
  }
  return null;
}

/** Writes profile.email. Returns why it failed, or null. */
async function saveAddress(profile: string, address: string, db: Db, now: Date): Promise<string | null> {
  try {
    await updateProfileFile(profile, "profile", (doc) => setAtPath(doc, ["email"], address));
  } catch (err) {
    return failureText(err);
  }
  refreshFieldChecks(profile, { db, now });
  return null;
}

/**
 * The mail part of the cached preflight report, after the same test preflight runs. Only a report
 * that had checked the mailbox is updated; its age and its other checks stay what they were.
 */
function refreshMailCheck(db: Db, profile: string, problem: PreflightIssue | null, now: Date): void {
  const cached = kvGet<PreflightReport>(db, profile, PREFLIGHT_KV_KEY)?.value;
  if (!cached?.checks.includes("mail")) return;
  const others = (issues: PreflightIssue[]) => issues.filter((i) => i.file !== ENV_FILE);
  const problems = [...others(cached.problems), ...(problem ? [problem] : [])];
  kvSet(db, profile, PREFLIGHT_KV_KEY, { ...cached, ok: problems.length === 0, problems, warnings: others(cached.warnings) }, now);
}

/** Why a save failed, without anything that was typed. */
function failureText(err: unknown): string {
  if (err instanceof ProfileError) return `Adres profile yazılamadı: ${err.message}`;
  if (err instanceof MailError) return "Ayarlar bu hâliyle kaydedilemiyor, alanları kontrol et.";
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return `Dosya yazılamadı${typeof code === "string" && /^[A-Z]{2,20}$/.test(code) ? ` (${code})` : ""}.`;
}

/** Saves address (also as profile.email) and password, then tries the connection. */
export async function saveMailSettings(profile: string, fd: FormData, opts: MailSettingsOptions = {}): Promise<MailFormState> {
  const address = text(fd, "address");
  const password = new Secret(text(fd, "password"));
  const fail = (errors: MailFormState["errors"], message?: string): MailFormState => ({ status: "error", errors, ...(message ? { message } : {}) });

  const addressError = checkAddress(address);
  if (addressError) return fail({ address: addressError });
  const typed = password.reveal() !== "";
  const stored = readMailAccount(profile);
  const db = opts.db ?? getDb();
  const now = opts.now ?? new Date();
  if (!typed && !stored?.hasPassword) {
    const failed = await saveAddress(profile, address, db, now);
    if (failed) return fail({}, failed);
    return { status: "saved", errors: {}, message: "Adres kaydedildi. Cevapların okunabilmesi için uygulama şifresini de gir." };
  }

  const errors: MailFormState["errors"] = {};
  const known = imapServerFor(address);
  const host = known?.host ?? text(fd, "host");
  const port = known?.port ?? parsePort(text(fd, "port") || String(IMAP_TLS_PORT));
  if (host === "") errors.host = "Bu adresin IMAP sunucusunu yaz (ör. imap.ornek.com). Sağlayıcının yardım sayfasında yazar.";
  else if (!isHostName(host)) errors.host = "Geçerli bir sunucu adı değil.";
  if (port === null) errors.port = "1-65535 arası bir sayı olmalı.";

  const sameAccount = stored !== null && stored.user.toLowerCase() === address.toLowerCase() && stored.host === host && stored.port === port;
  // A stored password is only ever sent to the server it was typed for.
  const passwordError = typed ? checkPassword(password, host) : sameAccount ? null : "Adres veya sunucu değişti: yeni uygulama şifresini gir.";
  if (passwordError) errors.password = passwordError;
  if (Object.keys(errors).length > 0 || port === null) return fail(errors);

  const failed = await saveAddress(profile, address, db, now);
  if (failed) return fail({}, failed);
  if (typed) {
    try {
      await writeMailConfig(profile, { host, port, user: address, password });
    } catch (err) {
      return fail({}, failureText(err));
    }
  }

  // Another mailbox: "son senkron" and the last success were about the old one.
  if (!sameAccount) upsertMailSync(db, profile, { lastSyncedAt: null, lastTestOkAt: null, lastError: null });
  const result = await testAndRecord(profile, { ...(opts.createClient ? { createClient: opts.createClient } : {}), db, now });
  const problem = result.ok ? null : mailProblem(result);
  refreshMailCheck(db, profile, problem, now);
  if (problem) return fail({}, `Kaydedildi ama bağlantı kurulamadı. ${problem.message_tr}`);
  // The new file works: the copy inside the repo folder is no longer needed.
  await clearLegacyPassword(profile).catch(() => {});
  return { status: "connected", errors: {}, message: "Kaydedildi, bağlantı çalışıyor." };
}

/** "Şifreyi sil": from the file and from the old place. The address stays. */
export async function removeMailPassword(profile: string, opts: Pick<MailSettingsOptions, "db" | "now"> = {}): Promise<MailFormState> {
  const db = opts.db ?? getDb();
  const now = opts.now ?? new Date();
  try {
    await deleteMailPassword(profile);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    return { status: "error", errors: {}, message: `Şifre silinemedi${typeof code === "string" ? ` (${code})` : ""}.` };
  }
  upsertMailSync(db, profile, { lastTestOkAt: null, lastError: null });
  kvDelete(db, profile, MAIL_TEST_KV_KEY);
  refreshMailCheck(db, profile, mailProblem({ ok: false, code: "MAIL_NOT_CONFIGURED", message: "" }), now);
  return { status: "saved", errors: {}, message: "Şifre silindi. Yeni bir şifre girilene kadar çalıştırma başlamaz." };
}
