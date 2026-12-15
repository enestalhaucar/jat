import { acceptsMail, type MailCandidate, matchMail, MATCHABLE_STATUSES } from "@/core/mail/prematch";
import { snippet } from "@/core/mail/text";
import { CONFIDENCE_VALUE, type MailConfidence, type MailPlan, planMail } from "@/core/mail/transitions";
import { TRANSITION_NOTE_LABELS, type TransitionNote } from "@/core/status";
import { type ApplicationStatus, MAIL_CLASS_LABELS, type MailClass } from "@/core/status-values";
import { getDb } from "@/io/db/client";
import {
  type Application,
  appendApplicationNote,
  applicationsByStatus,
  classifyEmail,
  type Db,
  type Email,
  getApplication,
  getEmail,
  getJob,
  linkEmail,
  listBlockedItems,
  listEmails,
  listStatusEvents,
  recordStatusChange,
  resolveBlockedItem,
  StaleWriteError,
  tx,
  updateApplication,
} from "@/io/db/repo";
import { MailError } from "@/io/mail/errors";
import { addJob } from "@/io/profile/edit";
import { existingProfileDir } from "@/io/profile/names";
import { updateProfileFile } from "@/io/profile/save";

/**
 * What happens to stored mail: the agent lists it, classifies it, and the matched application moves
 * (RULES §12.3). Shared by the CLI and the dashboard (manual link).
 *
 * Invariant: a mail has an application_id only once its class was applied to that application, in
 * the same transaction. An uncertain match is stored without one (the "eşleşmeyen mailler" list).
 */

/** blacklist.yaml reason of a rejected job (RULES §5). */
export const REJECTED_JOB_REASON = "red";

export interface MailStoreOptions {
  db?: Db;
  now?: Date;
}

// ---------------------------------------------------------------------------------------------
// Reading

export interface PendingMail {
  email_id: number;
  from: string | null;
  subject: string | null;
  received_at: string;
  snippet: string;
  candidates: { application_id: number; company: string; title: string; score: number; why: MailCandidate["why"] }[];
}

/** Unclassified mail, oldest first, with likely applications. Never the full body. */
export function pendingMails(profile: string, limit: number, opts: MailStoreOptions = {}): PendingMail[] {
  existingProfileDir(profile);
  const db = opts.db ?? getDb();
  const emails = listEmails(db, profile, { processed: false, limit });
  if (emails.length === 0) return [];
  const apps = applicationsByStatus(db, profile, MATCHABLE_STATUSES)
    .filter(acceptsMail)
    .map((app) => {
      const job = getJob(db, profile, app.jobId)!;
      return {
        applicationId: app.id,
        company: job.company,
        title: job.title,
        applyUrl: job.applyUrl,
        submittedAt: app.submittedAt,
        createdAt: app.createdAt,
      };
    });
  return emails.map((email) => ({
    email_id: email.id,
    from: email.fromAddr,
    subject: email.subject,
    received_at: email.receivedAt,
    snippet: snippet(email.text),
    candidates: matchMail({ ...email, from: email.fromAddr }, apps).map((c) => ({
      application_id: c.applicationId,
      company: c.company,
      title: c.title,
      score: c.score,
      why: c.why,
    })),
  }));
}

export function requireEmail(db: Db, profile: string, id: number): Email {
  const email = getEmail(db, profile, id);
  if (!email) throw new MailError("EMAIL_NOT_FOUND", `email ${id} not found for profile ${profile}`);
  return email;
}

function requireApplication(db: Db, profile: string, id: number): Application {
  const app = getApplication(db, profile, id);
  if (!app) throw new MailError("APPLICATION_NOT_FOUND", `application ${id} not found for profile ${profile}`);
  return app;
}

// ---------------------------------------------------------------------------------------------
// Applying

export interface MailOutcome {
  email_id: number;
  class: MailClass;
  /** null: unmatched, the owner links it on the dashboard. */
  application_id: number | null;
  status_before: ApplicationStatus | null;
  status_after: ApplicationStatus | null;
  /** Why the status did not simply move, or what to show next to it. */
  note?: TransitionNote;
  /** The job is on the job blacklist because of this mail. */
  blacklisted?: true;
  /** This call changed nothing: the mail already had this class / link. */
  already_done?: true;
}

function outcome(email: Email, plan: MailPlan | null): MailOutcome {
  return {
    email_id: email.id,
    class: email.class!,
    application_id: email.applicationId,
    status_before: plan?.before ?? null,
    status_after: plan?.after ?? null,
    ...(plan?.note ? { note: plan.note } : {}),
    ...(plan?.blacklistJob ? { blacklisted: true as const } : {}),
  };
}

function alreadyDone(db: Db, profile: string, email: Email): MailOutcome {
  const status = email.applicationId === null ? null : requireApplication(db, profile, email.applicationId).status;
  return {
    email_id: email.id,
    class: email.class!,
    application_id: email.applicationId,
    status_before: status,
    status_after: status,
    already_done: true,
  };
}

/** Text of the note on the application, readable on its own in the dashboard. */
function noteText(note: TransitionNote, email: Email, mailClass: MailClass): string {
  const subject = email.subject ? `: "${snippet(email.subject)}"` : "";
  return `${TRANSITION_NOTE_LABELS[note]} (${MAIL_CLASS_LABELS[mailClass]}${subject})`;
}

/** Status change, note and follow-ups of one mail. Runs inside the caller's transaction. */
function writePlan(db: Db, profile: string, app: Application, email: Email, mailClass: MailClass, plan: MailPlan, now: Date): void {
  if (plan.move) {
    recordStatusChange(db, {
      applicationId: app.id,
      profile,
      from: app.status,
      to: plan.move.to,
      statusReason: plan.move.statusReason,
      reason: MAIL_CLASS_LABELS[mailClass],
      by: "mail",
      emailId: email.id,
      now,
    });
    // An answer proves that an interrupted submit went through (RULES §8).
    if (app.status === "applying" || app.status === "blocked") {
      const attempt = listStatusEvents(db, profile, app.id).findLast((e) => e.toStatus === "applying");
      if (app.submittedAt === null && attempt) {
        updateApplication(db, profile, app.id, { submittedAt: new Date(attempt.createdAt) }, now);
      }
      for (const item of listBlockedItems(db, profile, { applicationId: app.id })) {
        resolveBlockedItem(db, profile, item.id, `e-posta: ${MAIL_CLASS_LABELS[mailClass]}`, now);
      }
    }
  }
  if (plan.note) appendApplicationNote(db, profile, app.id, { text: noteText(plan.note, email, mailClass), by: "mail" }, now);
}

/**
 * Applies `mailClass` to the application and stores the mail's side with `store`, atomically.
 * The blacklist file is written first: adding is idempotent, so if the database write then fails the
 * command can simply be repeated, while the other order could lose the blacklist entry.
 */
async function applyToApplication(
  db: Db,
  profile: string,
  email: Email,
  applicationId: number,
  mailClass: MailClass,
  now: Date,
  store: () => Email,
): Promise<MailOutcome> {
  const planned = requireApplication(db, profile, applicationId);
  const plan = planMail(planned, mailClass);
  if (plan.blacklistJob) {
    const job = getJob(db, profile, planned.jobId)!;
    await updateProfileFile(profile, "blacklist", (doc) => addJob(doc, job.url, REJECTED_JOB_REASON));
  }
  try {
    return tx(db, () => {
      const app = requireApplication(db, profile, applicationId);
      const current = requireEmail(db, profile, email.id);
      if (app.status !== planned.status || app.statusReason !== planned.statusReason) {
        throw new StaleWriteError(`application ${app.id} changed from ${planned.status} to ${app.status}`);
      }
      if (current.processedAt !== email.processedAt || current.applicationId !== email.applicationId) {
        throw new StaleWriteError(`email ${email.id} was changed meanwhile`);
      }
      // The mail first: status_events.email_id then points at a classified, linked mail.
      const stored = store();
      writePlan(db, profile, app, email, mailClass, plan, now);
      return outcome(stored, plan);
    });
  } catch (err) {
    if (err instanceof StaleWriteError) throw new MailError("STALE_WRITE", `${err.message}; run the command again`);
    throw err;
  }
}

// ---------------------------------------------------------------------------------------------
// Commands

export interface ClassifyInput {
  emailId: number;
  mailClass: MailClass;
  applicationId: number | null;
  confidence: MailConfidence;
}

/** What the mail list shows next to a mail that did not move an application. */
function emailNote(input: ClassifyInput): string | null {
  if (input.applicationId !== null && input.confidence === "low") {
    return `eşleşme kesin değil, önerilen başvuru: #${input.applicationId}`;
  }
  return input.mailClass === "verification" ? "doğrulama kodunu profil sahibi girer" : null;
}

/**
 * Stores the agent's class. Only a confident match with a known application moves it; `other` and
 * `verification` never do. Repeating the same call changes nothing; a different answer for a
 * classified mail is refused, because the first one may already have moved an application.
 */
export async function classifyMail(profile: string, input: ClassifyInput, opts: MailStoreOptions = {}): Promise<MailOutcome> {
  existingProfileDir(profile);
  const db = opts.db ?? getDb();
  const now = opts.now ?? new Date();
  const email = requireEmail(db, profile, input.emailId);
  const matched = input.confidence === "high" ? input.applicationId : null;

  if (email.processedAt !== null) {
    const sameMatch = matched === null || matched === email.applicationId;
    if (email.class === input.mailClass && sameMatch) return alreadyDone(db, profile, email);
    throw new MailError("ALREADY_CLASSIFIED", `email ${email.id} is already classified as ${email.class}; use mail link to match it`, {
      class: email.class,
      application_id: email.applicationId,
    });
  }
  if (input.applicationId !== null) requireApplication(db, profile, input.applicationId);

  const store = () =>
    classifyEmail(db, profile, email.id, {
      class: input.mailClass,
      confidence: CONFIDENCE_VALUE[input.confidence],
      applicationId: matched,
      note: emailNote(input),
      now,
    });
  if (matched === null) return outcome(store(), null);
  return applyToApplication(db, profile, email, matched, input.mailClass, now, store);
}

/**
 * The owner's manual match: links the mail and applies its stored class. Linking again to the same
 * application is a no-op. Moving a mail to another application does not undo what it did to the
 * first one; the owner corrects that status on the dashboard.
 */
export async function linkMail(
  profile: string,
  input: { emailId: number; applicationId: number },
  opts: MailStoreOptions = {},
): Promise<MailOutcome> {
  existingProfileDir(profile);
  const db = opts.db ?? getDb();
  const now = opts.now ?? new Date();
  const email = requireEmail(db, profile, input.emailId);
  requireApplication(db, profile, input.applicationId);
  if (email.class === null || email.processedAt === null) {
    throw new MailError("MAIL_NOT_CLASSIFIED", `email ${email.id} is not classified yet; classify it first`);
  }
  if (email.applicationId === input.applicationId) return alreadyDone(db, profile, email);
  return applyToApplication(db, profile, email, input.applicationId, email.class, now, () =>
    linkEmail(db, profile, email.id, input.applicationId),
  );
}
