import { normalizeCompany, normalizeTitle } from "@/core/rules/normalize";
import { STATUS_REASONS, UNCERTAIN_SUBMIT, type ApplicationStatus } from "@/core/status-values";
import { matchKey } from "@/core/text";

/**
 * Which applications a mail may belong to (RULES §12.3: sender domain, company name, position).
 * matchMail is a hint for the agent, which reads the mail and picks one or none. checkMatch is the
 * other half: a confident pick moves an application only if these facts support it too, so a
 * misread (or a mail written to mislead) cannot reject an unrelated application.
 */

export const MAX_CANDIDATES = 3;

/** What mail matching needs to know about an application row. */
export interface MailTarget {
  status: ApplicationStatus;
  statusReason: string | null;
  /** The row was in `applying` or `applied` at least once: the company may have the application. */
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

/** An answer may still come: submitted and not finished, or the outcome of the submit is unknown. */
export function awaitsAnswer(app: MailTarget): boolean {
  return AWAITS_ANSWER.includes(app.status) || isSubmitUnsettled(app);
}

/**
 * Applications a mail may belong to: everything that was submitted or may have been. Finished ones
 * (rejected, offer, skipped) that were submitted stay in, so a late mail about them is not taken
 * for another application of the same company; the status machine keeps their status.
 */
export function acceptsMail(app: MailTarget): boolean {
  return app.submitAttempted || awaitsAnswer(app);
}

/** Recruiting systems, by the key docs/sites and core/rules/job-url use for them where there is one. */
export const ATS_SENDER_DOMAINS: Readonly<Record<string, readonly string[]>> = {
  greenhouse: ["greenhouse.io", "greenhouse-mail.io"],
  lever: ["lever.co"],
  workday: ["myworkday.com", "myworkdayjobs.com", "myworkdaysite.com", "workday.com"],
  ashby: ["ashbyhq.com"],
  smartrecruiters: ["smartrecruiters.com"],
  workable: ["workable.com", "workablemail.com"],
  teamtailor: ["teamtailor.com", "teamtailor-mail.com"],
  bamboohr: ["bamboohr.com"],
  icims: ["icims.com"],
  jobvite: ["jobvite.com"],
  recruitee: ["recruitee.com"],
  breezy: ["breezy.hr"],
  personio: ["personio.com", "personio.de"],
  successfactors: ["successfactors.com", "successfactors.eu"],
  oracle: ["taleo.net", "oraclecloud.com"],
};
/** Test platforms: a company sends the invitation through them, no application form lives there. */
const ASSESSMENT_DOMAINS: readonly string[] = ["hackerrank.com", "codility.com", "testgorilla.com"];
const JOB_BOARD_DOMAINS: readonly string[] = ["linkedin.com", "indeed.com", "indeedemail.com", "glassdoor.com", "kariyer.net"];
const MAILBOX_DOMAINS: readonly string[] = [
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "yahoo.com", "icloud.com", "me.com",
  "mac.com", "yandex.com", "yandex.com.tr", "yandex.ru", "proton.me", "protonmail.com",
];

/** Whose domain a sender uses: the company's own (or an unknown one), or a system many share. */
export type SenderKind = "own" | "ats" | "assessment" | "board" | "mailbox";

/** The domain's kind, and for a recruiting system its key. Takes a registrable domain. */
export function senderKind(registrable: string | null): { kind: SenderKind; ats: string | null } {
  if (registrable !== null) {
    for (const [ats, domains] of Object.entries(ATS_SENDER_DOMAINS)) if (domains.includes(registrable)) return { kind: "ats", ats };
    if (ASSESSMENT_DOMAINS.includes(registrable)) return { kind: "assessment", ats: null };
    if (JOB_BOARD_DOMAINS.includes(registrable)) return { kind: "board", ats: null };
    if (MAILBOX_DOMAINS.includes(registrable)) return { kind: "mailbox", ats: null };
  }
  return { kind: "own", ats: null };
}

/**
 * Shared senders: the domain names the recruiting system or job board, not the company. The company
 * may still be the local part or the subdomain (acme@myworkday.com, acme.teamtailor-mail.com).
 */
export const SHARED_SENDER_DOMAINS: readonly string[] = [
  ...Object.values(ATS_SENDER_DOMAINS).flat(),
  ...ASSESSMENT_DOMAINS,
  ...JOB_BOARD_DOMAINS,
  ...MAILBOX_DOMAINS,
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
  | "board_receipt"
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
  board_receipt: 40,
  older_than_application: -40,
};

const TITLE_SIGNS: readonly MatchReason[] = ["title_in_subject", "title_partly_in_subject", "title_in_text"];

/** Clock differences between the mail server and this machine. */
export const CLOCK_SKEW_MS = 60 * 60 * 1000;

/**
 * A job board confirms a submit at once, and Indeed's receipt names only the position. Before: the
 * mail can be sent while the confirmation page is still being recorded.
 */
const RECEIPT_BEFORE_MS = 10 * 60 * 1000;
const RECEIPT_AFTER_MS = 15 * 60 * 1000;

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

export interface PreparedMail {
  receivedAt: number;
  /** matchKey form, like subject and text. */
  senderName: string;
  subject: string;
  text: string;
  /** Own domain of the sender; null for shared senders. */
  own: { label: string; registrable: string } | null;
  /** Local part and subdomain labels of a shared sender. */
  tenants: string[];
  /** Registrable domain of the sender, shared or not. */
  domain: string | null;
  /** matchKey of the local part and of every subdomain label ("jobalerts noreply"). */
  mailboxKey: string;
}

export function prepareMail(mail: MailForMatch): PreparedMail {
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
    domain: domain?.registrable ?? null,
    mailboxKey: matchKey([local, ...(domain?.sub ?? [])].join(" ")),
  };
}

function urlDomain(url: string | null | undefined): string | null {
  if (!url || !URL.canParse(url)) return null;
  const d = splitDomain(new URL(url).hostname);
  return d && !SHARED_SENDER_DOMAINS.includes(d.registrable) ? d.registrable : null;
}

function senderReason(mail: PreparedMail, app: Pick<ApplicationForMatch, "applyUrl">, companySquashed: string, firstWord: string): MatchReason | null {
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

interface Scored {
  candidate: MailCandidate;
  /** Uncapped sum: near 100 the cap would hide the distance between two candidates. */
  points: number;
  at: string;
}

/** What in the mail points at the application; its age is not judged here. */
export function matchSigns(mail: PreparedMail, app: Pick<ApplicationForMatch, "company" | "title" | "applyUrl">): MatchReason[] {
  const companyKey = matchKey(normalizeCompany(app.company));
  const why: MatchReason[] = [];
  const sender = senderReason(mail, app, squash(companyKey), companyKey.split(" ")[0] ?? "");
  if (sender) why.push(sender);
  // The strongest place the name appears; repeating it adds nothing.
  if (hasPhrase(mail.subject, companyKey)) why.push("company_in_subject");
  else if (hasPhrase(mail.senderName, companyKey)) why.push("company_in_sender_name");
  else if (hasPhrase(mail.text, companyKey)) why.push("company_in_text");
  const title = titleReason(mail, app.title);
  if (title) why.push(title);
  return why;
}

function isBoardReceipt(mail: PreparedMail, app: ApplicationForMatch, why: readonly MatchReason[]): boolean {
  if (!app.submittedAt || senderKind(mail.domain).kind !== "board" || !why.includes("title_in_subject")) return false;
  const age = mail.receivedAt - Date.parse(app.submittedAt);
  return age >= -RECEIPT_BEFORE_MS && age <= RECEIPT_AFTER_MS;
}

export interface MatchOptions {
  /** The mail was read as a receipt ("başvurun alındı"): only then does its timing say which application it is. */
  receipt?: boolean;
}

function scoreOne(mail: PreparedMail, app: ApplicationForMatch, opts: MatchOptions): Scored | null {
  const why = matchSigns(mail, app);
  // Without any sign of the company only the full title in the subject is worth showing.
  if (why.every((w) => TITLE_SIGNS.includes(w)) && !why.includes("title_in_subject")) return null;

  if (opts.receipt && isBoardReceipt(mail, app, why)) why.push("board_receipt");
  const since = Date.parse(app.submittedAt ?? app.createdAt);
  if (mail.receivedAt < since - CLOCK_SKEW_MS) why.push("older_than_application");

  const points = why.reduce((sum, w) => sum + POINTS[w], 0);
  if (points <= 0) return null;
  const { applicationId, company } = app;
  const candidate = { applicationId, company, title: app.title, score: Math.min(100, points), why };
  return { candidate, points, at: app.submittedAt ?? app.createdAt };
}

/** Best first; equal scores: the most recent application first. */
function rank(mail: MailForMatch, apps: readonly ApplicationForMatch[], opts: MatchOptions = {}): Scored[] {
  const prepared = prepareMail(mail);
  return apps
    .flatMap((app) => scoreOne(prepared, app, opts) ?? [])
    .sort(
      (a, b) =>
        b.candidate.score - a.candidate.score ||
        b.at.localeCompare(a.at) ||
        b.candidate.applicationId - a.candidate.applicationId,
    );
}

/** The best candidates for the agent to look at, at most MAX_CANDIDATES. */
export function matchMail(mail: MailForMatch, apps: readonly ApplicationForMatch[]): MailCandidate[] {
  return rank(mail, apps)
    .slice(0, MAX_CANDIDATES)
    .map((s) => s.candidate);
}

// ---------------------------------------------------------------------------------------------
// Confirming a pick

/** Points the picked application must be ahead of every other one: the smallest title sign. */
export const CLEAR_MARGIN = 10;

/** Why a confident pick is stored as unmatched instead. */
export const MATCH_REFUSALS = ["NOT_CANDIDATE", "OLDER_THAN_APPLICATION", "WEAK_MATCH", "AMBIGUOUS"] as const;
export type MatchRefusal = (typeof MATCH_REFUSALS)[number];

export const MATCH_REFUSAL_LABELS: Record<MatchRefusal, string> = {
  NOT_CANDIDATE: "mailde bu başvuruya işaret eden bir şey yok",
  OLDER_THAN_APPLICATION: "mail başvurudan eski",
  WEAK_MATCH: "mailde yalnızca zayıf işaretler var",
  AMBIGUOUS: "mail başka bir başvuruya da ait olabilir",
};

/** Signs an unrelated mail also shows: a newsletter names companies, domains look alike, titles repeat. */
function isWeak(why: readonly MatchReason[]): boolean {
  const only = (...signs: MatchReason[]) => why.every((w) => signs.includes(w));
  return only(...TITLE_SIGNS) || only("company_in_text", "title_partly_in_subject") || only("sender_domain_similar");
}

/** null: the mail's own facts single out this application. */
export function checkMatch(
  mail: MailForMatch,
  apps: readonly ApplicationForMatch[],
  applicationId: number,
  opts: MatchOptions = {},
): MatchRefusal | null {
  const ranked = rank(mail, apps, opts);
  const picked = ranked.find((s) => s.candidate.applicationId === applicationId);
  if (!picked) return "NOT_CANDIDATE";
  if (picked.candidate.why.includes("older_than_application")) return "OLDER_THAN_APPLICATION";
  if (isWeak(picked.candidate.why)) return "WEAK_MATCH";
  return ranked.every((s) => s === picked || picked.points - s.points >= CLEAR_MARGIN) ? null : "AMBIGUOUS";
}
