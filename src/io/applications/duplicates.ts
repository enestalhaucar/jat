import { canonicalUrl } from "@/core/rules/normalize";
import { type ApplicationStatus, UNCERTAIN_SUBMIT } from "@/core/status-values";
import { type Db, type Job, num, numOrNull, str, strOrNull } from "@/io/db/repo";

/**
 * The last duplicate check before an application is prepared (RULES §5, across sites). At
 * `job add` a posting is compared before its apply URL is known, so two rows can turn out to be
 * the same posting once both are evaluated.
 *
 * `job add`'s findDuplicate answers "is this known?" and looks at the first match only. Here the
 * other row's state matters: exactly one of the two must be applied to, so
 *  - a row with a real submit attempt always wins, whatever the ids;
 *  - a posting judged on its own (skipped, suspicious) wins: the same posting is not retried;
 *  - between two live rows the older one wins;
 *  - a row skipped as DUPLICATE, or never evaluated (`found`), does not count, so two rows can
 *    never skip each other.
 */

export interface DuplicateJob {
  jobId: number;
  applicationId: number | null;
  status: ApplicationStatus | null;
}

const ATTEMPTED: readonly ApplicationStatus[] = ["applying", "applied", "seen", "interview", "offer", "rejected", "silent"];

function wins(other: { jobId: number; status: ApplicationStatus | null; reason: string | null }, job: Job): boolean {
  const { status, reason } = other;
  if (status === null || status === "found") return false;
  if (ATTEMPTED.includes(status) || (status === "blocked" && reason === UNCERTAIN_SUBMIT)) return true;
  if (status === "skipped") return reason !== "DUPLICATE";
  if (status === "suspicious") return true;
  return other.jobId < job.id;
}

/** Another job of the profile with the same listing or apply URL that this one must yield to. */
export function findWinningDuplicate(db: Db, job: Job): DuplicateJob | null {
  const apply = job.applyUrl ? (canonicalUrl(job.applyUrl) ?? job.applyUrl) : job.canonicalUrl;
  const rows = db
    .prepare(
      `SELECT j.id AS job_id, a.id AS application_id, a.status AS status, a.status_reason AS reason
       FROM jobs j LEFT JOIN applications a ON a.job_id = j.id AND a.profile = j.profile
       WHERE j.profile = :profile AND j.id <> :id
         AND (j.canonical_url IN (:listing, :apply) OR j.apply_url IN (:listing, :apply))
       ORDER BY j.id`,
    )
    .all({ profile: job.profile, id: job.id, listing: job.canonicalUrl, apply });
  for (const row of rows) {
    const applicationId = numOrNull(row, "application_id");
    const other = {
      jobId: num(row, "job_id"),
      status: applicationId === null ? null : (str(row, "status") as ApplicationStatus),
      reason: strOrNull(row, "reason"),
    };
    if (wins(other, job)) return { jobId: other.jobId, applicationId, status: other.status };
  }
  return null;
}
