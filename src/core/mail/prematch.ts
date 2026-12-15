import { normalizeCompany, normalizeTitle } from "@/core/rules/normalize";
import { STATUS_REASONS, UNCERTAIN_SUBMIT, type ApplicationStatus } from "@/core/status-values";
import { matchKey } from "@/core/text";

/**
 * Which applications a mail may belong to (RULES §12.3: sender domain, company name, position).
 * A hint for the agent, never a decision: the agent reads the mail, picks one or none, and
 * only a confident pick moves an application.
 */

export const MAX_CANDIDATES = 3;

/** What mail matching needs to know about an application row. */
export interface MailTarget {
  status: ApplicationStatus;
  statusReason: string | null;
  /** The row entered `applying` at least once: submit was pressed, so the site may have taken it. */
  submitAttempted: boolean;
}

/** Submitted or being submitted: an answer is expected. */
const AWAITS_ANSWER: readonly ApplicationStatus[] = ["applying", "applied", "seen", "interview", "silent"];
/** Where a row can be while nobody knows yet whether a pressed submit went through. */
const UNSETTLED: readonly ApplicationStatus[] = ["found", "scored", "queued", "dry", "blocked"];
/** Block reasons that mean "the site may already have the application", among those this build knows. */
const SUBMIT_PENDING_REASONS: readonly string[] = [UNCERTAIN_SUBMIT, "AWAITING_CODE"].filter((r) =>
  (STATUS_REASONS as readonly string[]).includes(r),
);

/**
 * Submit was pressed but the outcome is not recorded (RULES §8). The reason of the stop does not
 * matter: a CAPTCHA or a code prompt after the click says nothing about what the site stored.
 */
export function isSubmitUnsettled(app: MailTarget): boolean {
  if (app.submitAttempted) return UNSETTLED.includes(app.status);
  return app.status === "blocked" && app.statusReason !== null && SUBMIT_PENDING_REASONS.includes(app.statusReason);
}

/**
 * Applications a mail may belong to: everything that was submitted or may have been. Finished ones
 * (rejected, offer, skipped) that were submitted stay in, so a late mail about them is not taken
 * for another application of the same company; the status machine keeps their status.
 */
export function acceptsMail(app: MailTarget): boolean {
  return app.submitAttempted || AWAITS_ANSWER.includes(app.status) || isSubmitUnsettled(app);
}

/**
 * Shared senders: the domain names the recruiting system or job board, not the company. The company
 * may still be the local part or the subdomain (acme@myworkday.com, acme.teamtailor-mail.com).
 */
export const SHARED_SENDER_DOMAINS: readonly string[] = [
  // ATS
  "greenhouse.io", "greenhouse-mail.io", "lever.co", "myworkday.com", "myworkdayjobs.com", "workday.com", "ashbyhq.com",
  "smartrecruiters.com", "workable.com", "workablemail.com", "teamtailor.com", "teamtailor-mail.com", "bamboohr.com",
  "icims.com", "jobvite.com", "recruitee.com", "breezy.hr", "personio.com", "personio.de", "successfactors.com",
  "successfactors.eu", "taleo.net", "oraclecloud.com", "hackerrank.com", "codility.com", "testgorilla.com",
  // job boards
  "linkedin.com", "indeed.com", "indeedemail.com", "glassdoor.com", "kariyer.net",
  // mailbox providers
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "yahoo.com", "icloud.com", "yandex.com",
];

export interface MailForMatch {
  /** `Name <addr>` or a bare address. */
  from: string | null;
  fromDomain: string | null;
  subject: string | null;
  text: string | null;
  /** ISO timestamp. */
  receivedAt: string;
}

export interface ApplicationForMatch {
  applicationId: number;
  company: string;
  title: string;
  applyUrl?: string | null;
  submittedAt?: string | null;
  createdAt: string;
}

export type MatchReason =
  | "sender_domain"
  | "sender_domain_similar"
  | "sender_tenant"
  | "apply_url_domain"
  | "company_in_sender_name"
  | "company_in_subject"
  | "company_in_text"
  | "title_in_subject"
  | "title_partly_in_subject"
  | "title_in_text"
  | "older_than_application";

export interface MailCandidate {
  applicationId: number;
  company: string;
  title: string;
  /** 0-100. */
  score: number;
  why: MatchReason[];
}

const POINTS: Record<MatchReason, number> = {
  sender_domain: 50,
  sender_tenant: 50,
  apply_url_domain: 45,
  sender_domain_similar: 30,
  company_in_subject: 35,
  company_in_sender_name: 35,
  company_in_text: 20,
  title_in_subject: 20,
  title_partly_in_subject: 10,
  title_in_text: 10,
  older_than_application: -40,
};

/** Clock differences between the mail server and this machine. */
const CLOCK_SKEW_MS = 60 * 60 * 1000;

/** Words that appear in most titles; alone they say nothing about which opening is meant. */
const WEAK_TITLE_WORDS = new Set(["senior", "junior", "mid", "lead", "and", "ve", "of", "the", "remote", "i", "ii", "iii"]);

const SECOND_LEVEL = new Set(["com", "co", "org", "net", "gov", "edu", "ac", "bel", "k12"]);

/** "mail.acme.com.tr" → { label: "acme", registrable: "acme.com.tr", sub: ["mail"] }. */
export function splitDomain(domain: string): { label: string; registrable: string; sub: string[] } | null {
  const labels = domain.toLowerCase().replace(/\.$/, "").split(".");
  if (labels.length < 2 || labels.some((l) => l === "")) return null;
  const suffixLen = labels.length >= 3 && labels.at(-1)!.length === 2 && SECOND_LEVEL.has(labels.at(-2)!) ? 2 : 1;
  const at = labels.length - suffixLen - 1;
  return { label: labels[at]!, registrable: labels.slice(at).join("."), sub: labels.slice(0, at) };
}

function squash(s: string): string {
  return matchKey(s).replace(/[^\p{L}\p{N}]/gu, "");
}

function hasPhrase(haystackKey: string, phraseKey: string): boolean {
  return phraseKey !== "" && ` ${haystackKey} `.includes(` ${phraseKey} `);
}

/** "Acme Recruiting <no-reply@x.io>" → { name, local }. */
function splitSender(from: string | null): { name: string; local: string } {
  const m = /^(.*?)<?([^<>\s@]+)@[^<>\s@]+>?\s*$/.exec(from ?? "");
  return m ? { name: m[1]!, local: m[2]! } : { name: "", local: "" };
}

interface PreparedMail {
  receivedAt: number;
  senderName: string;
  subject: string;
  text: string;
  /** Own domain of the sender; null for shared senders. */
  own: { label: string; registrable: string } | null;
  /** Local part and subdomain labels of a shared sender. */
  tenants: string[];
}

function prepare(mail: MailForMatch): PreparedMail {
  const { name, local } = splitSender(mail.from);
  const domain = mail.fromDomain ? splitDomain(mail.fromDomain) : null;
  const shared = domain !== null && SHARED_SENDER_DOMAINS.includes(domain.registrable);
  return {
    receivedAt: Date.parse(mail.receivedAt),
    senderName: matchKey(name),
    subject: matchKey(mail.subject ?? ""),
    text: matchKey(mail.text ?? ""),
    own: domain && !shared ? { label: squash(domain.label), registrable: domain.registrable } : null,
    tenants: shared && domain ? [local, ...domain.sub].map(squash).filter((t) => t !== "") : [],
  };
}

function urlDomain(url: string | null | undefined): string | null {
  if (!url || !URL.canParse(url)) return null;
  const d = splitDomain(new URL(url).hostname);
  return d && !SHARED_SENDER_DOMAINS.includes(d.registrable) ? d.registrable : null;
}

function senderReason(mail: PreparedMail, app: ApplicationForMatch, companySquashed: string, firstWord: string): MatchReason | null {
  if (companySquashed !== "" && mail.tenants.includes(companySquashed)) return "sender_tenant";
  if (!mail.own) return null;
  if (mail.own.label === companySquashed) return "sender_domain";
  if (urlDomain(app.applyUrl) === mail.own.registrable) return "apply_url_domain";
  const label = mail.own.label;
  const similar =
    (companySquashed.length >= 4 && label.startsWith(companySquashed)) ||
    (label.length >= 4 && companySquashed.startsWith(label)) ||
    (firstWord.length >= 4 && label.startsWith(firstWord));
  return similar ? "sender_domain_similar" : null;
}

function titleReason(mail: PreparedMail, title: string): MatchReason | null {
  const key = normalizeTitle(title);
  if (hasPhrase(mail.subject, key)) return "title_in_subject";
  const words = [...new Set(key.split(" "))].filter((w) => w !== "" && !WEAK_TITLE_WORDS.has(w));
  const hits = words.filter((w) => hasPhrase(mail.subject, w)).length;
  if (words.length > 0 && hits === words.length) return "title_in_subject";
  if (hasPhrase(mail.text, key)) return "title_in_text";
  return hits > 0 && hits * 2 >= words.length ? "title_partly_in_subject" : null;
}

function scoreOne(mail: PreparedMail, app: ApplicationForMatch): MailCandidate | null {
  const companyKey = matchKey(normalizeCompany(app.company));
  const why: MatchReason[] = [];
  const sender = senderReason(mail, app, squash(companyKey), companyKey.split(" ")[0] ?? "");
  if (sender) why.push(sender);
  // The strongest place the name appears; repeating it adds nothing.
  if (hasPhrase(mail.subject, companyKey)) why.push("company_in_subject");
  else if (hasPhrase(mail.senderName, companyKey)) why.push("company_in_sender_name");
  else if (hasPhrase(mail.text, companyKey)) why.push("company_in_text");
  const companyKnown = why.length > 0;
  const title = titleReason(mail, app.title);
  if (title) why.push(title);
  // Without any sign of the company only the full title in the subject is worth showing.
  if (!companyKnown && title !== "title_in_subject") return null;

  const since = Date.parse(app.submittedAt ?? app.createdAt);
  if (mail.receivedAt < since - CLOCK_SKEW_MS) why.push("older_than_application");

  const score = Math.min(100, Math.max(0, why.reduce((sum, w) => sum + POINTS[w], 0)));
  return score === 0 ? null : { applicationId: app.applicationId, company: app.company, title: app.title, score, why };
}

/** Best first, at most MAX_CANDIDATES; equal scores: the most recent application first. */
export function matchMail(mail: MailForMatch, apps: readonly ApplicationForMatch[]): MailCandidate[] {
  const prepared = prepare(mail);
  return apps
    .flatMap((app) => {
      const c = scoreOne(prepared, app);
      return c ? [{ c, at: app.submittedAt ?? app.createdAt }] : [];
    })
    .sort((a, b) => b.c.score - a.c.score || b.at.localeCompare(a.at) || b.c.applicationId - a.c.applicationId)
    .slice(0, MAX_CANDIDATES)
    .map(({ c }) => c);
}
