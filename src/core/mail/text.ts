/**
 * Mail body → the short plain text JAT stores (RULES §12.4: kept only in the local database).
 * Pure. The input is untrusted and can be large, so the HTML reader is a single forward scan
 * (no backtracking regexes over the whole body).
 */

export const MAX_MAIL_TEXT_CHARS = 4000;
export const MAX_SNIPPET_CHARS = 400;
/** A longer link is tracking noise that would eat the text budget. */
const MAX_LINK_CHARS = 1000;

// ---------------------------------------------------------------------------------------------
// MIME structure

/** The part of an IMAP BODYSTRUCTURE node this module reads. */
export interface MimeNode {
  part?: string | undefined;
  type: string;
  disposition?: string | undefined;
  childNodes?: MimeNode[] | undefined;
}

export interface TextParts {
  plain?: string;
  html?: string;
}

/** First inline text/plain and text/html parts. A forwarded message or an attachment is not the body. */
export function findTextParts(root: MimeNode): TextParts {
  const out: TextParts = {};
  const visit = (node: MimeNode, isRoot: boolean): void => {
    const type = node.type.toLowerCase();
    if (node.disposition?.toLowerCase() === "attachment") return;
    if (type.startsWith("message/") && !isRoot) return;
    if (node.childNodes?.length) {
      for (const child of node.childNodes) visit(child, false);
      return;
    }
    const part = node.part ?? "1"; // a single-part message: its body is part 1
    if (type === "text/plain") out.plain ??= part;
    else if (type === "text/html") out.html ??= part;
  };
  visit(root, true);
  return out;
}

// ---------------------------------------------------------------------------------------------
// HTML → text

const BLOCK_TAGS = new Set([
  "address", "article", "blockquote", "br", "dd", "div", "dl", "dt", "footer", "form", "h1", "h2", "h3", "h4", "h5",
  "h6", "header", "hr", "li", "main", "ol", "p", "pre", "section", "table", "td", "th", "tr", "ul",
]);
/** Elements whose content is not text. */
const SKIPPED_TAGS = new Set(["head", "style", "script", "title", "template", "noscript", "svg"]);

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", bull: "•",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", laquo: "«", raquo: "»", middot: "·", copy: "©", reg: "®", trade: "™",
  euro: "€", pound: "£", zwnj: "", zwj: "", shy: "",
  ccedil: "ç", Ccedil: "Ç", ouml: "ö", Ouml: "Ö", uuml: "ü", Uuml: "Ü", auml: "ä", Auml: "Ä", szlig: "ß",
  scedil: "ş", Scedil: "Ş", gbreve: "ğ", Gbreve: "Ğ", inodot: "ı", imath: "ı", Idot: "İ", acirc: "â", icirc: "î",
  ucirc: "û", eacute: "é", egrave: "è",
};

function decodeEntities(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([A-Za-z]{2,8}));/g, (whole, dec, hex, name) => {
    if (name !== undefined) return ENTITIES[name as string] ?? whole;
    const code = dec !== undefined ? Number(dec) : parseInt(hex as string, 16);
    const valid = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
    return valid ? String.fromCodePoint(code) : "";
  });
}

function hrefOf(tag: string): string | null {
  const m = /\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(tag);
  const href = m ? decodeEntities(m[1] ?? m[2] ?? m[3] ?? "").trim() : "";
  return /^https?:\/\/\S+$/i.test(href) && href.length <= MAX_LINK_CHARS ? href : null;
}

/**
 * Visible text with line breaks at block elements. Links are kept as "text (url)": the owner opens
 * interview and test links from the dashboard (RULES §12.4).
 */
export function htmlToText(html: string): string {
  const lower = html.toLowerCase();
  const out: string[] = [];
  let link: { href: string; from: number } | null = null;
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt === -1) {
      out.push(decodeEntities(html.slice(i).replace(/\s+/g, " ")));
      break;
    }
    if (lt > i) out.push(decodeEntities(html.slice(i, lt).replace(/\s+/g, " ")));

    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      if (end === -1) break;
      i = end + 3;
      continue;
    }
    if (!/[a-zA-Z/!?]/.test(html[lt + 1] ?? "")) {
      out.push("<"); // "a < b"
      i = lt + 1;
      continue;
    }
    const gt = html.indexOf(">", lt + 1);
    if (gt === -1) break;
    const tag = html.slice(lt, gt + 1);
    i = gt + 1;
    const m = /^<(\/?)([a-zA-Z][a-zA-Z0-9]*)/.exec(tag);
    if (!m) continue;
    const closing = m[1] === "/";
    const name = m[2]!.toLowerCase();

    if (!closing && SKIPPED_TAGS.has(name)) {
      if (tag.endsWith("/>")) continue;
      const end = lower.indexOf(`</${name}`, i);
      if (end === -1) {
        if (name === "head") continue; // unclosed <head>: the body may still follow
        break;
      }
      const close = html.indexOf(">", end);
      if (close === -1) break;
      i = close + 1;
      continue;
    }
    if (name === "a") {
      if (link) {
        const label = out.slice(link.from).join("").trim();
        if (label !== "" && label !== link.href) out.push(` (${link.href})`);
        else if (label === "") out.push(link.href);
        link = null;
      }
      const href = closing ? null : hrefOf(tag);
      if (href) link = { href, from: out.length };
      continue;
    }
    if (BLOCK_TAGS.has(name)) out.push("\n");
  }
  return out.join("");
}

// ---------------------------------------------------------------------------------------------
// Cleaning

/** Drops control and zero-width characters, tidies spaces, at most one empty line in a row. */
export function tidy(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[\p{Zl}\p{Zp}]/gu, "\n")
    .replace(/(?![\n\t])[\p{Cc}\p{Cf}\p{DI}]/gu, "")
    .split("\n")
    .map((line) => line.replace(/[\t\p{Zs}]+/gu, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const REPLY_HEADERS: readonly RegExp[] = [
  /^On .{6,200} wrote:$/i,
  /^.{6,200} tarihinde .{0,200}(?:yazdı|şunu yazdı|şunları yazdı):$/iu,
  /^-{2,}\s*(?:Original Message|Orijinal İleti|Özgün İleti|Forwarded message|İletilen ileti)\s*-{2,}$/iu,
];
const HEADER_FROM = /^(?:From|Kimden|Gönderen):\s/iu;
const HEADER_NEXT = /^(?:Sent|Date|To|Gönderildi|Gönderilme|Tarih|Kime)\b.*:/iu;

function startsQuote(lines: string[], i: number): boolean {
  const line = lines[i]!;
  if (line.length > 500) return false;
  if (REPLY_HEADERS.some((re) => re.test(line))) return true;
  // "On Mon, 14 Dec 2026, Acme <jobs@acme.com>" + "wrote:" wrapped onto the next line
  const next = lines[i + 1] ?? "";
  if (/^(?:On |.* tarihinde)/iu.test(line) && next.length < 200 && REPLY_HEADERS.some((re) => re.test(`${line} ${next}`))) return true;
  return HEADER_FROM.test(line) && lines.slice(i + 1, i + 4).some((l) => HEADER_NEXT.test(l));
}

/**
 * Removes the quoted previous mail. If nothing is left (a forwarded mail is all quote) the text is
 * returned unchanged, so the classification still has something to read.
 */
export function stripQuoted(text: string): string {
  const lines = text.split("\n");
  const kept: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (startsQuote(lines, i)) break;
    if (!/^>/.test(lines[i]!)) kept.push(lines[i]!);
  }
  const result = kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return result === "" ? text : result;
}

/** Cuts at `max` UTF-16 units without splitting a surrogate pair. */
export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  return `${/[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut}…`;
}

/** The stored text: text/plain, or the HTML part when there is no usable plain part. */
export function mailText(body: { plain?: string | null; html?: string | null }): string {
  const plain = tidy(body.plain ?? "");
  const text = plain !== "" ? plain : tidy(htmlToText(body.html ?? ""));
  return truncate(stripQuoted(text), MAX_MAIL_TEXT_CHARS);
}

/** One line for `mail pending`: no links (the agent never opens them), at most 400 characters. */
export function snippet(text: string | null): string {
  const line = (text ?? "").replace(/https?:\/\/\S+/gi, "[link]").replace(/\s+/g, " ").trim();
  return truncate(line, MAX_SNIPPET_CHARS);
}
