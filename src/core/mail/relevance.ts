import { CLOCK_SKEW_MS, matchSigns, type MatchReason, prepareMail, senderKind } from "@/core/mail/prematch";

/**
 * Privacy filter of the application mailbox (RULES §12): it may be the owner's personal inbox, so
 * only mail about a known application is downloaded and stored. Decided from the envelope alone,
 * before any body is requested. Everything that is not relevant is dropped without a trace.
 *
 * The filter only lets mail in. Which application a stored mail belongs to, and whether that is
 * certain, is still decided by the agent and checkMatch (prematch.ts).
 */

/** Change it when a rule below changes: synced mailboxes are then looked through once more. */
export const RELEVANCE_VERSION = 1;

export interface MailEnvelope {
  /** `Name <addr>` or a bare address. */
  from: string | null;
  fromDomain: string | null;
  subject: string | null;
  /** ISO timestamp. */
  receivedAt: string;
}

/** An application that was sent, or may have been. */
export interface RelevanceTarget {
  company: string;
  title: string;
  /** Where the form is, or the posting when that is not known. */
  applyUrl: string | null;
  /** ISO timestamp: no mail about this application can be older. */
  since: string;
  /** An answer is still expected. */
  open: boolean;
  /** Keys of ATS_SENDER_DOMAINS the application went through. */
  ats: readonly string[];
}

/** `application`: names a known application. `open_ats`: a recruiting system an open one uses, company unknown. */
export type MailRelevance = "application" | "open_ats";

// Subjects are compared in matchKey form: lower case, Turkish letters folded, punctuation as spaces.
const words = (...alternatives: string[]) => new RegExp(`(?:^| )(?:${alternatives.join("|")})(?= |$)`, "u");

/** A step of a running application. */
const PROCESS_WORDS = [
  "applications?(?! (?:developer|engineer|support|security|specialist|architect|manager))",
  "applied",
  "applying",
  "candidacy",
  "candidature",
  "interviews?",
  "assessment",
  "coding (?:test|challenge|exercise)",
  "take home",
  "job offer",
  "offer letter",
  "basvuru\\p{L}*",
  "mulakat\\p{L}*",
  "gorusme\\p{L}*",
  "is teklif\\p{L}*",
];
const PROCESS = words(...PROCESS_WORDS);

/** Weaker: recruiting in general. */
const RECRUITING = words(
  ...PROCESS_WORDS,
  "candidates?",
  "recruit(?:er|ing|ment)",
  "hiring (?:process|team|manager)",
  "position",
  "role",
  "vacancy",
  "resume",
  "cv",
  "ozgecmis\\p{L}*",
  "pozisyon\\p{L}*",
  "aday(?:lik\\p{L}*|imiz)?",
  "ise alim\\p{L}*",
  "insan kaynaklari",
);

/** Job alerts, recommendations, newsletters, digests. */
const ALERT_SUBJECT = words(
  "job alerts?",
  "new jobs?",
  "similar jobs?",
  "jobs? (?:for you|in|near|matching|you)",
  "\\d+ (?:new |more |yeni )?(?:jobs?|is ilan\\p{L}*|ilan\\p{L}*)",
  "recommended",
  "(?:is|are|now) hiring",
  "apply now",
  "newsletter",
  "digest",
  "weekly",
  "haftalik",
  "bulten\\p{L}*",
  "is ilanlari",
  "yeni (?:is )?ilan\\p{L}*",
  "(?:is|ilan) alarm\\p{L}*",
  "hemen basvur\\p{L}*",
  "(?:sana|size) uygun",
  "onerilen",
);
const ALERT_SENDER = /alert|alarm|digest|newsletter|bulten|recommend|suggest|marketing|promo|listings|\b(?:news|match)\b/;

/** What a shop, bank or online service writes to its customers: the company is also an employer. */
const CUSTOMER_SUBJECT = words(
  "siparis\\p{L}*", "kargo\\p{L}*", "teslimat\\p{L}*", "sepet\\p{L}*", "iade\\p{L}*", "kupon\\p{L}*", "indirim\\p{L}*",
  "kampanya\\p{L}*", "fatura\\p{L}*", "ekstre\\p{L}*", "hesap ozet\\p{L}*", "odeme\\p{L}*", "bakiye\\p{L}*", "kredi\\p{L}*",
  "abonelik\\p{L}*", "sifre\\p{L}*", "guvenlik uyari\\p{L}*",
  "orders?", "invoice", "receipt", "payment", "shipped", "shipping", "delivery", "delivered", "refund", "statement",
  "sale", "discount", "coupon", "subscription", "password", "security alert", "sign in", "new login",
);

/** Indeed relays the employer's own messages from this domain. */
const EMPLOYER_RELAY = "indeedemail.com";

/** null: not about an application. Its body must not be fetched and nothing about it stored. */
export function mailRelevance(mail: MailEnvelope, targets: readonly RelevanceTarget[]): MailRelevance | null {
  const m = prepareMail({ ...mail, text: null });
  const { kind, ats } = senderKind(m.domain);
  const process = PROCESS.test(m.subject);
  const recruiting = RECRUITING.test(m.subject);
  const alert = ALERT_SUBJECT.test(m.subject) || ALERT_SENDER.test(m.mailboxKey);
  // A job board's alert may well mention an application ("jobs like the one you applied to").
  if (alert && (kind === "board" || !process)) return null;

  let openAts = false;
  for (const target of targets) {
    if (!(m.receivedAt >= Date.parse(target.since) - CLOCK_SKEW_MS)) continue;
    const signs = matchSigns(m, target);
    const has = (...wanted: MatchReason[]) => wanted.some((w) => signs.includes(w));
    const named = has("company_in_subject", "company_in_sender_name");
    const titled = has("title_in_subject");

    let about: boolean;
    switch (kind) {
      case "own":
        about =
          (has("sender_domain", "apply_url_domain") && (recruiting || titled || !CUSTOMER_SUBJECT.test(m.subject))) ||
          (has("sender_domain_similar") && (recruiting || titled)) ||
          (named && (recruiting || titled));
        break;
      case "ats":
      case "assessment":
        about = named || titled || has("sender_tenant");
        break;
      case "board":
        about = (named || titled) && (process || m.domain === EMPLOYER_RELAY);
        break;
      case "mailbox":
        // A friend who writes about the company is not the company: its name must be the sender's.
        about = recruiting && matchSigns({ ...m, subject: "" }, target).some((s) => s === "company_in_sender_name" || s === "sender_tenant");
        break;
    }
    if (about) return "application";
    openAts ||= ats !== null && target.open && target.ats.includes(ats);
  }
  return openAts ? "open_ats" : null;
}
