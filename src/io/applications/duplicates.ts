import { placeKey } from "@/core/rules/dedupe";
import { normalizeCompany, normalizeTitle, sameJobUrl } from "@/core/rules/normalize";
import { lastSubmitOf, submitAttemptOf } from "@/core/status";
import { type ApplicationStatus, isSentOutsideJat, type RemoteType } from "@/core/status-values";
import { type Application, type Db, type Job, listStatusEvents, num, numOrNull, type Row, str, strOrNull } from "@/io/db/repo";

/**
 * Duplicate checks with everything known about a posting (RULES §5, across sites). `job add` sees
 * only the listing: its location text and its own URL. After `eval save` there is an apply URL and
 * an extraction, and two rows can turn out to be the same posting, so `app prepare` and `app
 * applying` compare again.
 *
 * Two ways to be the same:
 *  - the same address (sameJobUrl: the site's job id where there is one);
 *  - the same company, title and place, where the place comes from the extraction. This one counts
 *    only against applications that were sent or may have been: before that nothing is lost by
 *    preparing both, and the second is stopped when the first is sent.
 * The same company and title in a different (or unknown) place may be another opening: the owner
 * decides (findPossibleDuplicate).
 */

export interface DuplicateJob {
  jobId: number;
  applicationId: number | null;
  status: ApplicationStatus | null;
}

const OUTCOMES: readonly ApplicationStatus[] = ["applied", "seen", "interview", "offer", "rejected", "silent"];

interface Posting {
  jobId: number;
  urls: string[];
  /** Names as listed and as extracted: "Acme" on LinkedIn may be "Acme Payments" on the company page. */
  companies: string[];
  titles: string[];
  /** City, "remote", country, or "" when unknown. */
  place: string;
}

interface Other extends Posting {
  applicationId: number | null;
  status: ApplicationStatus | null;
  reason: string | null;
}

function posting(p: {
  jobId: number;
  urls: (string | null)[];
  companyNorm: string;
  titleNorm: string;
  location: string | null;
  remoteType: string | null;
  extracted: { company?: string | null; title?: string | null; location?: string | null; remote_type?: string | null } | null;
}): Posting {
  const x = p.extracted;
  const keys = (stored: string, seen: string | null | undefined, norm: (s: string) => string) =>
    [...new Set([stored, seen ? norm(seen) : ""])].filter((k) => k !== "");
  return {
    jobId: p.jobId,
    urls: p.urls.filter((u): u is string => u !== null),
    companies: keys(p.companyNorm, x?.company, normalizeCompany),
    titles: keys(p.titleNorm, x?.title, normalizeTitle),
    place: placeKey(x?.location ?? p.location, (x?.remote_type ?? p.remoteType) as RemoteType | null),
  };
}

function postingOf(job: Job): Posting {
  return posting({ ...job, jobId: job.id, urls: [job.canonicalUrl, job.applyUrl], extracted: job.extracted as never });
}

function toOther(row: Row): Other {
  const applicationId = numOrNull(row, "application_id");
  return {
    ...posting({
      jobId: num(row, "job_id"),
      urls: [str(row, "canonical_url"), strOrNull(row, "apply_url")],
      companyNorm: str(row, "company_norm"),
      titleNorm: str(row, "title_norm"),
      location: strOrNull(row, "location"),
      remoteType: strOrNull(row, "remote_type"),
      extracted: {
        company: strOrNull(row, "x_company"),
        title: strOrNull(row, "x_title"),
        location: strOrNull(row, "x_location"),
        remote_type: strOrNull(row, "x_remote_type"),
      },
    }),
    applicationId,
    status: applicationId === null ? null : (str(row, "status") as ApplicationStatus),
    reason: strOrNull(row, "reason"),
  };
}

function otherJobs(db: Db, profile: string, excludeJobId: number | undefined): Other[] {
  const x = (key: string) => `json_extract(j.extracted_json, '$.${key}') AS x_${key}`;
  return db
    .prepare(
      `SELECT j.id AS job_id, j.canonical_url, j.apply_url, j.company_norm, j.title_norm, j.location, j.remote_type,
              ${x("company")}, ${x("title")}, ${x("location")}, ${x("remote_type")},
              a.id AS application_id, a.status AS status, a.status_reason AS reason
       FROM jobs j LEFT JOIN applications a ON a.job_id = j.id AND a.profile = j.profile
       WHERE j.profile = ? AND j.id <> ? ORDER BY j.id`,
    )
    .all(profile, excludeJobId ?? -1)
    .map(toOther);
}

const meets = (a: readonly string[], b: readonly string[]) => a.some((v) => b.includes(v));
const sameAddress = (a: Posting, b: Posting) => a.urls.some((u) => b.urls.some((v) => sameJobUrl(u, v)));
const sameOpening = (a: Posting, b: Posting) => meets(a.companies, b.companies) && meets(a.titles, b.titles);

/** Known jobs with this address, as the listing or the apply URL, oldest first. */
export function jobsWithUrl(db: Db, profile: string, url: string, excludeJobId?: number): number[] {
  return otherJobs(db, profile, excludeJobId)
    .filter((o) => o.urls.some((u) => sameJobUrl(u, url)))
    .map((o) => o.jobId);
}

/**
 * When the application was (or may have been) sent, or null when it never was: the moment of the
 * send, not of the company's answer, so a later mail does not look like a new application. A press
 * the site visibly refused does not count; what was sent without JAT does, from the moment it was
 * recorded: an approval given before that did not know about it. A job the owner re-queued and that
 * then lost to another row as DUPLICATE does not count either, so two rows can never stop each other.
 */
function sentAt(db: Db, profile: string, other: Other): Date | null {
  if (other.applicationId === null) return null;
  const events = listStatusEvents(db, profile, other.applicationId);
  const firstOutcome = events.find((e) => OUTCOMES.includes(e.toStatus));
  const lost = submitAttemptOf(events) === "requeued" && other.status === "skipped" && other.reason === "DUPLICATE";
  if (!firstOutcome && lost) return null;
  const pressed = lastSubmitOf(events);
  const byHand = events.findLast((e) => isSentOutsideJat(e.reason));
  const sent = (byHand && (!pressed || byHand.id > pressed.id) ? byHand : pressed) ?? firstOutcome;
  return sent ? new Date(sent.createdAt) : null;
}

/**
 * Between two rows with the same address exactly one must be applied to:
 *  - a row that was sent always wins, whatever the ids;
 *  - a posting judged on its own (skipped, suspicious) wins: the same posting is not retried;
 *  - between two live rows the older one wins;
 *  - a row skipped as DUPLICATE, or never evaluated (`found`), does not count, so two rows can
 *    never skip each other.
 */
function winsUnsent(other: Other, jobId: number): boolean {
  if (other.status === null || other.status === "found") return false;
  if (other.status === "skipped") return other.reason !== "DUPLICATE";
  return other.status === "suspicious" || other.jobId < jobId;
}

export type DuplicateMatch = "url" | "posting";

/** Another job of the profile that is the same posting and that this one must yield to. */
export function findWinningDuplicate(db: Db, job: Job): (DuplicateJob & { match: DuplicateMatch }) | null {
  const mine = postingOf(job);
  for (const other of otherJobs(db, job.profile, job.id)) {
    const url = sameAddress(mine, other);
    const samePosting = mine.place !== "" && mine.place === other.place && sameOpening(mine, other);
    if (!url && !samePosting) continue;
    if (sentAt(db, job.profile, other) !== null || (url && winsUnsent(other, job.id))) {
      return { jobId: other.jobId, applicationId: other.applicationId, status: other.status, match: url ? "url" : "posting" };
    }
  }
  return null;
}

/**
 * An application that was sent for the same company and title in a different or unknown place. The
 * owner's approval settles it: once they approved this row after it was queued for that reason, only
 * something sent later asks again.
 */
export function findPossibleDuplicate(db: Db, app: Application, job: Job): DuplicateJob | null {
  const asked = listStatusEvents(db, app.profile, app.id).findLast((e) => e.toStatus === "queued" && e.reason === "POSSIBLE_DUPLICATE");
  const settled = asked && app.queueApprovedAt !== null && app.queueApprovedAt >= asked.createdAt ? new Date(asked.createdAt) : null;
  const mine = postingOf(job);
  for (const other of otherJobs(db, app.profile, job.id)) {
    if (!sameOpening(mine, other)) continue;
    const sent = sentAt(db, app.profile, other);
    if (sent === null || (settled && sent <= settled)) continue;
    return { jobId: other.jobId, applicationId: other.applicationId, status: other.status };
  }
  return null;
}
