import { readFileSync, statSync } from "node:fs";
import { chmod, mkdir, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { inspect } from "node:util";
import { MailError } from "@/io/mail/errors";
import { configDir } from "@/io/paths";
import { existingProfileDir } from "@/io/profile/names";
import { writeAtomic } from "@/io/profile/save";

/**
 * The mailbox account (RULES §12.1): ~/.config/jat/<profile>.env, outside the repo, written by the
 * dashboard. The old place, .env in the profile folder, is read when that file does not exist. Only
 * the CLI and the dashboard server read them, only here, and nothing is put into process.env.
 * Values never appear in an error: a message names the key only (someone may have pasted the
 * password on the wrong line).
 */

/** Old place, inside the profile folder. Also the `file` of mail problems in a preflight report. */
export const ENV_FILE = ".env";
const REQUIRED_KEYS = ["JAT_IMAP_HOST", "JAT_IMAP_USER", "JAT_IMAP_PASSWORD"] as const;
const PORT_KEY = "JAT_IMAP_PORT";
const PASSWORD_KEY = "JAT_IMAP_PASSWORD";
const DEFAULT_PORT = 993;
/** JAT_IMAP_USER of .env.example; still there = not filled in. */
const TEMPLATE_USER = "adsoyad.jobs@gmail.com";

/** Holds the password so that printing, logging or serialising the config cannot show it. */
export class Secret {
  readonly #value: string;
  constructor(value: string) {
    this.#value = value;
  }
  reveal(): string {
    return this.#value;
  }
  toString(): string {
    return "[redacted]";
  }
  toJSON(): string {
    return "[redacted]";
  }
  [inspect.custom](): string {
    return "[redacted]";
  }
}

export interface MailConfig {
  host: string;
  port: number;
  user: string;
  password: Secret;
}

/**
 * KEY=VALUE lines; `#` comment lines, blank lines, `export ` and one pair of surrounding quotes are
 * handled. There are no inline comments: a `#` after the `=` belongs to the value (passwords).
 */
export function parseEnv(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const raw of text.replace(/^\p{Cf}/u, "").split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(line);
    if (!m) continue;
    let value = m[2]!.trim();
    const quote = value[0];
    if (value.length >= 2 && (quote === '"' || quote === "'") && value.endsWith(quote)) value = value.slice(1, -1);
    out.set(m[1]!, value);
  }
  return out;
}

/**
 * Google shows app passwords as four groups of four letters, and copying them often brings
 * non-breaking spaces along; the password itself has no spaces.
 */
function normalizePassword(value: string): string {
  return /^[a-z]{4}(?:\s[a-z]{4}){3}$/i.test(value) ? value.replace(/\s/g, "") : value;
}

function notConfigured(message: string, keys: string[]): MailError {
  return new MailError("MAIL_NOT_CONFIGURED", message, keys.length ? { keys } : undefined);
}

export function isHostName(value: string): boolean {
  return value.length <= 253 && /^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/.test(value);
}

/** 1-65535, or null. */
export function parsePort(raw: string): number | null {
  const port = Number(raw);
  return /^\d{1,5}$/.test(raw) && port >= 1 && port <= 65535 ? port : null;
}

// ---------------------------------------------------------------------------------------------
// Reading

/** The file outside the repo. The profile name is checked, so it cannot leave the folder. */
export function mailEnvPath(profile: string): string {
  existingProfileDir(profile);
  return path.join(configDir(), `${profile}.env`);
}

function legacyEnvPath(profile: string): string {
  return path.join(existingProfileDir(profile), ENV_FILE);
}

function readIfPresent(file: string): string | null {
  try {
    return readFileSync(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw notConfigured("the mailbox settings file cannot be read", []);
  }
}

function readEnv(profile: string): Map<string, string> | null {
  const text = readIfPresent(mailEnvPath(profile)) ?? readIfPresent(legacyEnvPath(profile));
  return text === null ? null : parseEnv(text);
}

/** Reads and checks the profile's IMAP settings, or throws MAIL_NOT_CONFIGURED. */
export function readMailConfig(profile: string): MailConfig {
  const env = readEnv(profile);
  if (env === null) throw notConfigured(`profile ${profile} has no mailbox settings`, []);

  const missing: string[] = REQUIRED_KEYS.filter((key) => (env.get(key) ?? "") === "");
  if (env.get("JAT_IMAP_USER") === TEMPLATE_USER) missing.push("JAT_IMAP_USER");
  if (missing.length > 0) throw notConfigured(`the mailbox settings have no value for ${missing.join(", ")}`, missing);

  const host = env.get("JAT_IMAP_HOST")!;
  if (!isHostName(host)) throw notConfigured("JAT_IMAP_HOST is not a host name", ["JAT_IMAP_HOST"]);
  const port = parsePort(env.get(PORT_KEY) || String(DEFAULT_PORT));
  if (port === null) throw notConfigured(`${PORT_KEY} is not a port number`, [PORT_KEY]);
  return { host, port, user: env.get("JAT_IMAP_USER")!, password: new Secret(normalizePassword(env.get(PASSWORD_KEY)!)) };
}

/** What the dashboard may know about the stored account: everything but the password. */
export interface MailAccount {
  user: string;
  host: string;
  port: number;
  hasPassword: boolean;
}

/** null: nothing usable is stored. */
export function readMailAccount(profile: string): MailAccount | null {
  let env: Map<string, string> | null;
  try {
    env = readEnv(profile);
  } catch (err) {
    if (err instanceof MailError) return null;
    throw err;
  }
  if (env === null) return null;
  const user = env.get("JAT_IMAP_USER") ?? "";
  const host = env.get("JAT_IMAP_HOST") ?? "";
  const port = parsePort(env.get(PORT_KEY) || String(DEFAULT_PORT));
  // A value that is not what its key says may be a misplaced password: it is not shown.
  if (user === TEMPLATE_USER || !/^[^\s@]+@[^\s@]+$/.test(user) || !isHostName(host) || port === null) return null;
  return { user, host, port, hasPassword: (env.get(PASSWORD_KEY) ?? "") !== "" };
}

// ---------------------------------------------------------------------------------------------
// Writing

const FILE_MODE = 0o600;
const DIR_MODE = 0o700;

/** Can the value be stored on one line and read back unchanged? */
export function isStorable(value: string): boolean {
  return value !== "" && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value);
}

/** Always quoted: parseEnv takes off exactly one pair, so spaces, # and quotes inside survive. */
const setting = (key: string, value: string | number) => `${key}="${value}"`;

/** Writes the file outside the repo (0600, its folder 0700) in one step. */
export async function writeMailConfig(profile: string, config: MailConfig): Promise<void> {
  const file = mailEnvPath(profile);
  const password = normalizePassword(config.password.reveal());
  if (!isStorable(password) || !isStorable(config.user) || !isHostName(config.host)) {
    throw notConfigured("the mailbox settings cannot be stored", []);
  }
  const dir = path.dirname(file);
  await mkdir(dir, { recursive: true, mode: DIR_MODE });
  await chmod(dir, DIR_MODE); // it may have existed with other rights
  const content = [
    "# JAT: başvuru e-postası. Dashboard > Ayarlar yazar, yalnızca JAT okur.",
    setting("JAT_IMAP_HOST", config.host),
    setting(PORT_KEY, config.port),
    setting("JAT_IMAP_USER", config.user),
    setting(PASSWORD_KEY, password),
    "",
  ].join("\n");
  await writeAtomic(file, content, FILE_MODE);
}

/** Empties the password in the old place; everything else in that file stays. */
export async function clearLegacyPassword(profile: string): Promise<void> {
  const file = legacyEnvPath(profile);
  const text = readIfPresent(file);
  if (text === null) return;
  const cleared = text.replace(/^([ \t]*(?:export[ \t]+)?JAT_IMAP_PASSWORD[ \t]*=).*$/gm, "$1");
  if (cleared !== text) await writeAtomic(file, cleared, statSync(file).mode & 0o777);
}

/** Deletes the stored password from both places, and what an interrupted write may have left. */
export async function deleteMailPassword(profile: string): Promise<void> {
  const file = mailEnvPath(profile);
  const dir = path.dirname(file);
  await rm(file, { force: true });
  const leftovers = (await readdir(dir).catch(() => [])).filter((f) => f.startsWith(`.${profile}.env.`) && f.endsWith(".tmp"));
  for (const name of leftovers) await rm(path.join(dir, name), { force: true });
  await clearLegacyPassword(profile);
}
