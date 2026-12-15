import {
  acceptsMail,
  type ApplicationForMatch,
  checkMatch,
  type MailCandidate,
  type MailTarget,
  MATCH_REFUSAL_LABELS,
  matchMail,
  type MatchRefusal,
} from "@/core/mail/prematch";
import { snippet } from "@/core/mail/text";
import { CONFIDENCE_VALUE, type MailConfidence, type MailPlan, planMail } from "@/core/mail/transitions";
import type { TransitionNote } from "@/core/status";
import { APPLICATION_STATUSES, type ApplicationStatus, MAIL_CLASS_LABELS, type MailClass } from "@/core/status-values";
import { closeBlockedItems } from "@/io/applications/transitions";
import { getDb } from "@/io/db/client";
import {
  appendApplicationNote,
  type Application,
  applicationsByStatus,
  classifyEmail,
  type Db,
  type Email,
  getApplication,
  getEmail,
  getJob,
  linkEmail,
  listEmails,
  listStatusEvents,
  num,
  recordStatusChange,
  StaleWriteError,
  tx,
  updateApplication,
} from "@/io/db/repo";
import { MailError } from "@/io/mail/errors";
import { addJob, removeJob } from "@/io/profile/edit";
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

/** When submit was last pressed for this application, or null. */
function lastSubmitAttempt(db: Db, profile: string, applicationId: number): Date | null {
  const event = listStatusEvents(db, profile, applicationId).findLast((e) => e.toStatus === "applying");
  return event ? new Date(event.createdAt) : null;
}

/** Pressed by the agent (`applying`) or sent by the owner (`applied`): the company may answer. */
const SENT_STATUSES: readonly ApplicationStatus[] = ["applying", "applied"];

function mailTarget(db: Db, profile: string, app: Application): MailTarget {
  const submitAttempted = listStatusEvents(db, profile, app.id).some((e) => SENT_STATUSES.includes(e.toStatus));
  return { status: app.status, statusReason: app.statusReason, submitAttempted };
}

/** Every application a mail of this profile may belong to. */
function matchableApplications(db: Db, profile: string): ApplicationForMatch[] {
  const attempted = new Set(
    db
      .prepare("SELECT DISTINCT application_id AS id FROM status_events WHERE profile = ? AND to_status IN (?, ?)")
      .all(profile, ...SENT_STATUSES)
      .map((r) => num(r, "id")),
  );
  return applicationsByStatus(db, profile, APPLICATION_STATUSES)
    .filter((app) => acceptsMail({ status: app.status, statusReason: app.statusReason, submitAttempted: attempted.has(app.id) }))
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
}

/** Unclassified mail, oldest first, with likely applications. Never the full body. */
export function pendingMails(profile: string, limit: number, opts: MailStoreOptions = {}): PendingMail[] {
  existingProfileDir(profile);
  const db = opts.db ?? getDb();
  const emails = listEmails(db, profile, { processed: false, limit });
  if (emails.length === 0) return [];
  const apps = matchableApplications(db, profile);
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
  /** The agent was sure, the mail's facts do not support it: stored as unmatched for the owner. */
  match_refused?: MatchRefusal;
  /** The mail was linked to this application before; its status was not changed back. */
  moved_from?: number;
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

/**
 * An answer proves that a pressed submit went through (RULES §8): the submit time is the moment the
 * button was pressed, and the owner has nothing left to decide.
 */
function settleSubmit(db: Db, profile: string, app: Application, now: Date): void {
  const attemptedAt = lastSubmitAttempt(db, profile, app.id);
  if (app.submittedAt === null && attemptedAt) {
    updateApplication(db, profile, app.id, { submittedAt: attemptedAt }, now);
  }
  closeBlockedItems(db, profile, app.id, app.status, now);
}

/** Writes what planMail decided: the status change with its mail, and the note. */
function writePlan(db: Db, profile: string, app: Application, plan: MailPlan, emailId: number, now: Date): void {
  if (plan.move) {
    const { application } = recordStatusChange(db, {
      applicationId: app.id,
      profile,
      from: app.status,
      to: plan.move.to,
      statusReason: plan.move.statusReason,
      by: "mail",
      emailId,
      now,
    });
    settleSubmit(db, profile, application, now);
  }
  if (plan.note) appendApplicationNote(db, profile, app.id, { text: plan.note, by: "mail" }, now);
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
  const plan = planMail(mailTarget(db, profile, planned), mailClass);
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
      writePlan(db, profile, app, plan, email.id, now);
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
function emailNote(input: ClassifyInput, refused: MatchRefusal | null): string | null {
  if (refused) return `eşleştirilmedi: ${MATCH_REFUSAL_LABELS[refused]}; önerilen başvuru: #${input.applicationId}`;
  if (input.applicationId !== null && input.confidence === "low") {
    return `eşleşme kesin değil, önerilen başvuru: #${input.applicationId}`;
  }
  return input.mailClass === "verification" ? "doğrulama kodunu profil sahibi girer" : null;
}

/**
 * Stores the agent's class. Only a confident match that the mail's own facts support (checkMatch)
 * moves the application; `other` and `verification` never do. Repeating the same call changes
 * nothing; a different answer for a classified mail is refused, because the first one may already
 * have moved an application.
 */
export async function classifyMail(profile: string, input: ClassifyInput, opts: MailStoreOptions = {}): Promise<MailOutcome> {
  existingProfileDir(profile);
  const db = opts.db ?? getDb();
  const now = opts.now ?? new Date();
  const email = requireEmail(db, profile, input.emailId);
  const claimed = input.confidence === "high" ? input.applicationId : null;
  if (input.applicationId !== null) requireApplication(db, profile, input.applicationId);

  const refused = () =>
    claimed === null ? null : checkMatch({ ...email, from: email.fromAddr }, matchableApplications(db, profile), claimed);

  if (email.processedAt !== null) {
    if (email.class === input.mailClass) {
      if (claimed === null || claimed === email.applicationId) return alreadyDone(db, profile, email);
      const refusal = email.applicationId === null ? refused() : null;
      if (refusal) return { ...alreadyDone(db, profile, email), match_refused: refusal };
    }
    throw new MailError("ALREADY_CLASSIFIED", `email ${email.id} is already classified as ${email.class}; use mail link to match it`, {
      class: email.class,
      application_id: email.applicationId,
    });
  }

  const refusal = refused();
  const matched = refusal ? null : claimed;
  const store = () =>
    classifyEmail(db, profile, email.id, {
      class: input.mailClass,
      confidence: CONFIDENCE_VALUE[refusal ? "low" : input.confidence],
      applicationId: matched,
      note: emailNote(input, refusal),
      now,
    });
  if (matched === null) return { ...outcome(store(), null), ...(refusal ? { match_refused: refusal } : {}) };
  return applyToApplication(db, profile, email, matched, input.mailClass, now, store);
}

/** What the application a mail was taken away from shows; its status is the owner's to correct. */
function movedAwayNote(email: Email, applicationId: number): string {
  return `"${MAIL_CLASS_LABELS[email.class!]}" maili (#${email.id}) #${applicationId} numaralı başvuruya taşındı; bu başvurunun durumu yanlışsa elle düzelt`;
}

/**
 * The owner's manual match: links the mail and applies its stored class, without checkMatch (the
 * owner knows). Linking again to the same application is a no-op. Moving a mail to another
 * application leaves a note on the first one but does not undo what the mail did there: a status is
 * taken back by the owner on the application page (see undoMailBlacklist).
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
  const previous = email.applicationId;
  const moved = await applyToApplication(db, profile, email, input.applicationId, email.class, now, () => {
    if (previous !== null) {
      appendApplicationNote(db, profile, previous, { text: movedAwayNote(email, input.applicationId), by: "user" }, now);
    }
    return linkEmail(db, profile, email.id, input.applicationId);
  });
  return previous === null ? moved : { ...moved, moved_from: previous };
}

/**
 * After the owner took a wrong rejection back (`user_set` away from `rejected`): removes the job
 * from the job blacklist if the mail put it there. An entry with another reason, or from a
 * rejection the owner ever set, is the owner's and stays. Returns whether an entry was removed.
 */
export async function undoMailBlacklist(profile: string, applicationId: number, opts: Pick<MailStoreOptions, "db"> = {}): Promise<boolean> {
  const db = opts.db ?? getDb();
  const app = requireApplication(db, profile, applicationId);
  const rejections = listStatusEvents(db, profile, applicationId).filter((e) => e.toStatus === "rejected");
  if (app.status === "rejected" || rejections.length === 0 || rejections.some((e) => e.by !== "mail")) return false;
  const { url } = getJob(db, profile, app.jobId)!;
  const { result } = await updateProfileFile(profile, "blacklist", (doc) => {
    const jobs = (doc.toJS() as { jobs?: { url?: unknown; reason?: unknown }[] | null } | null)?.jobs ?? [];
    const byMail = jobs.some((j) => j.url === url && j.reason === REJECTED_JOB_REASON);
    return byMail ? removeJob(doc, url) : "absent";
  });
  return result === "removed";
}
