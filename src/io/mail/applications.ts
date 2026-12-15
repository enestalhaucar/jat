import { acceptsMail, type ApplicationForMatch, awaitsAnswer, senderKind, splitDomain } from "@/core/mail/prematch";
import type { RelevanceTarget } from "@/core/mail/relevance";
import { knownJobUrl } from "@/core/rules/job-url";
import { APPLICATION_STATUSES, type ApplicationStatus } from "@/core/status-values";
import { type Application, applicationsByStatus, type Db, getJob, type Job, num, str } from "@/io/db/repo";

/** The applications mail can be about (RULES §12): everything that was sent or may have been. */

/** Pressed by the agent (`applying`) or sent by the owner (`applied`): the company may answer. */
export const SENT_STATUSES: readonly ApplicationStatus[] = ["applying", "applied"];

/**
 * An application the owner made by hand is recorded when they press the button, which can be days
 * after they applied; the receipt is older than the record by then.
 */
export const OWNER_RECORD_DELAY_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface MailApplication extends ApplicationForMatch {
  relevance: RelevanceTarget;
}

interface FirstSent {
  at: string;
  byOwner: boolean;
}

function firstSent(db: Db, profile: string): Map<number, FirstSent> {
  const out = new Map<number, FirstSent>();
  const rows = db
    .prepare(
      `SELECT application_id, to_status, by, created_at FROM status_events
       WHERE profile = ? AND to_status IN (?, ?) ORDER BY created_at, id`,
    )
    .all(profile, ...SENT_STATUSES);
  for (const r of rows) {
    const id = num(r, "application_id");
    if (!out.has(id)) out.set(id, { at: str(r, "created_at"), byOwner: str(r, "by") === "user" });
  }
  return out;
}

function mailSince(app: Application, sent: FirstSent | undefined): string {
  if (!sent) return app.submittedAt ?? app.createdAt;
  if (!sent.byOwner) return sent.at;
  const delayed = new Date(Date.parse(sent.at) - OWNER_RECORD_DELAY_DAYS * DAY_MS).toISOString();
  return delayed < app.createdAt ? delayed : app.createdAt;
}

function atsKeys(app: Application, job: Job): string[] {
  const keys = [app.applySite, job.ats];
  for (const raw of [job.applyUrl, job.url]) {
    if (!raw || !URL.canParse(raw)) continue;
    const url = new URL(raw);
    keys.push(knownJobUrl(url)?.id?.site ?? null, senderKind(splitDomain(url.hostname)?.registrable ?? null).ats);
  }
  return [...new Set(keys.flatMap((k) => (k ? [k.toLowerCase()] : [])))].sort();
}

/** Every application a mail of this profile may belong to. */
export function matchableApplications(db: Db, profile: string): MailApplication[] {
  const sent = firstSent(db, profile);
  return applicationsByStatus(db, profile, APPLICATION_STATUSES).flatMap((app) => {
    const target = { status: app.status, statusReason: app.statusReason, submitAttempted: sent.has(app.id) };
    if (!acceptsMail(target)) return [];
    const job = getJob(db, profile, app.jobId)!;
    return {
      applicationId: app.id,
      company: job.company,
      title: job.title,
      applyUrl: job.applyUrl,
      submittedAt: app.submittedAt,
      createdAt: app.createdAt,
      relevance: {
        company: job.company,
        title: job.title,
        applyUrl: job.applyUrl ?? job.url,
        since: mailSince(app, sent.get(app.id)),
        open: awaitsAnswer(target),
        ats: atsKeys(app, job),
      },
    };
  });
}
