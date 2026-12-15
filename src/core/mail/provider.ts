/** IMAP servers that can be told from the address. Pure: the settings card uses it in the browser too. */

export interface ImapServer {
  host: string;
  port: number;
}

export const IMAP_TLS_PORT = 993;
export const GMAIL_HOST = "imap.gmail.com";

const SERVERS: Readonly<Record<string, string>> = {
  "gmail.com": GMAIL_HOST,
  "googlemail.com": GMAIL_HOST,
  "icloud.com": "imap.mail.me.com",
  "me.com": "imap.mail.me.com",
  "mac.com": "imap.mail.me.com",
};

/** null: the owner has to name the server. */
export function imapServerFor(address: string): ImapServer | null {
  const domain = address.trim().toLowerCase().split("@").at(-1) ?? "";
  const host = address.includes("@") && Object.hasOwn(SERVERS, domain) ? SERVERS[domain]! : null;
  return host === null ? null : { host, port: IMAP_TLS_PORT };
}
