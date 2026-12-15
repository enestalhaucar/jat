import { readFileSync } from "node:fs";
import path from "node:path";
import { inspect } from "node:util";
import { MailError } from "@/io/mail/errors";
import { existingProfileDir } from "@/io/profile/names";

/**
 * profiles/<name>/.env (RULES §12.1). Only the CLI and the dashboard server read it, only here, and
 * nothing is put into process.env. Values never appear in an error: a message names the key only
 * (someone may have pasted the password on the wrong line).
 */

export const ENV_FILE = ".env";
const REQUIRED_KEYS = ["JAT_IMAP_HOST", "JAT_IMAP_USER", "JAT_IMAP_PASSWORD"] as const;
const PORT_KEY = "JAT_IMAP_PORT";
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

/** Reads and checks the profile's IMAP settings, or throws MAIL_NOT_CONFIGURED. */
export function readMailConfig(profile: string): MailConfig {
  const file = path.join(existingProfileDir(profile), ENV_FILE);
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    throw notConfigured(`no readable ${ENV_FILE} in profile ${profile}`, []);
  }
  const env = parseEnv(text);

  const missing: string[] = REQUIRED_KEYS.filter((key) => (env.get(key) ?? "") === "");
  if (env.get("JAT_IMAP_USER") === TEMPLATE_USER) missing.push("JAT_IMAP_USER");
  if (missing.length > 0) throw notConfigured(`${ENV_FILE} has no value for ${missing.join(", ")}`, missing);

  const host = env.get("JAT_IMAP_HOST")!;
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/.test(host)) {
    throw notConfigured(`${ENV_FILE}: JAT_IMAP_HOST is not a host name`, ["JAT_IMAP_HOST"]);
  }
  const rawPort = env.get(PORT_KEY) || String(DEFAULT_PORT);
  const port = Number(rawPort);
  if (!/^\d{1,5}$/.test(rawPort) || port < 1 || port > 65535) {
    throw notConfigured(`${ENV_FILE}: ${PORT_KEY} is not a port number`, [PORT_KEY]);
  }
  return {
    host,
    port,
    user: env.get("JAT_IMAP_USER")!,
    password: new Secret(normalizePassword(env.get("JAT_IMAP_PASSWORD")!)),
  };
}
