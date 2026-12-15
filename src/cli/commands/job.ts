import { readFileSync, statSync } from "node:fs";
import type { Command } from "commander";
import { z } from "zod";
import { acceptedOrThrow, cliTx, transitionOrThrow } from "@/cli/lifecycle";
import { CliError, printJson } from "@/cli/output";
import { profileAction } from "@/cli/commands/profile";
import { DEFAULT_TIME_ZONE } from "@/core/limits";
import type { ProfileData } from "@/core/profile/schema";
import { companyFilter, jobFilter, keywordFilter } from "@/core/rules/blacklist";
import type { FilterResult, ReasonCode } from "@/core/rules/codes";
import { dedupeKey, type JobKeys, jobKeys } from "@/core/rules/dedupe";
import { knownJobUrl } from "@/core/rules/job-url";
import { canonicalUrl } from "@/core/rules/normalize";
import { ALL_SITE_KEYS, type SiteKey, siteKey } from "@/core/sites";
import { APPLIED_ELSEWHERE, type ApplicationStatus } from "@/core/status-values";
import { localDay } from "@/core/time";
import { jobsWithUrl } from "@/io/applications/duplicates";
import { localDate } from "@/io/applications/folder";
import { checkTransition, closeBlockedItems } from "@/io/applications/transitions";
import { getDb } from "@/io/db/client";
import {
  appendApplicationNote,
  type Application,
  type Db,
  findJobByCanonicalUrl,
  findJobByDedupeKey,
  getApplicationByJob,
  getJob,
  insertApplication,
  insertJob,
  isUniqueViolation,
  type Job,
  listStatusEvents,
  tx,
  updateApplication,
} from "@/io/db/repo";
import { loadProfileOrThrow } from "@/io/profile/load";

/**
 * `jat job add` / `jat job check` (plan P9a): the agent registers a posting found in the browser
 * and gets the duplicate (RULES §5, across sites) and blacklist answers immediately. `jat job
 * applied-elsewhere` / `import-applied`: postings a site shows as applied to by the owner.
 *
 * Order of the answers: duplicate first (the job is already known, whatever its blacklist state),
 * then blacklist (company incl. current_employer, job URL, keyword), then insert.
 * A duplicate or blocked answer is a normal result (exit 0), not an error.
 */

/** Raw posting text and extraction files larger than this are refused (FILE_TOO_LARGE). */
export const MAX_INPUT_FILE_BYTES = 1024 * 1024;

/** The one key of a site (src/core/sites.ts): limits, pauses and closures are counted by it. */
export function checkSite(raw: string): SiteKey {
  const site = siteKey(raw);
  if (site === null) {
    throw new CliError("INVALID_SITE", `unknown site ${JSON.stringify(raw)}; valid keys: ${ALL_SITE_KEYS.join(", ")}`, { valid: ALL_SITE_KEYS });
  }
  return site;
}

/** Reads a UTF-8 input file the agent wrote (page text, extraction JSON). */
export function readInputFile(filePath: string, option: string): string {
  let size: number;
  try {
    const st = statSync(filePath);
    if (!st.isFile()) throw new Error("not a file");
    size = st.size;
  } catch {
    throw new CliError("FILE_NOT_FOUND", `${option}: no readable file at ${JSON.stringify(filePath)}`);
  }
  if (size > MAX_INPUT_FILE_BYTES) {
    throw new CliError("FILE_TOO_LARGE", `${option}: file is ${size} bytes, the limit is ${MAX_INPUT_FILE_BYTES}`);
  }
  return readFileSync(filePath, "utf8");
}

export function parseId(raw: string, option: string): number {
  const id = Number(raw);
  if (!/^\d+$/.test(raw.trim()) || !Number.isSafeInteger(id) || id <= 0) {
    throw new CliError("INVALID_ID", `${option} must be a positive integer, got ${JSON.stringify(raw)}`);
  }
  return id;
}

export type DuplicateMatch = "canonical_url" | "apply_url" | "dedupe_key";

export interface DuplicateAnswer {
  duplicate: true;
  blocked: false;
  match: DuplicateMatch;
  job_id: number;
  application_id: number | null;
  application_status: ApplicationStatus | null;
}

export interface BlockedAnswer {
  duplicate: false;
  blocked: true;
  code: ReasonCode;
  detail?: string;
}

export interface ClearAnswer {
  duplicate: false;
  blocked: false;
}

export type CheckAnswer = DuplicateAnswer | BlockedAnswer | ClearAnswer;

export interface CheckInput {
  /** Any job or ATS URL; must be http(s). */
  url: string;
  company?: string | null;
  title?: string | null;
  location?: string | null;
  rawText?: string | null;
  /** Ignore this job when looking for duplicates (re-checking a job's own apply_url, P9b). */
  excludeJobId?: number;
}

function duplicateAnswer(db: Db, profile: string, job: Job, match: DuplicateMatch): DuplicateAnswer {
  const app = getApplicationByJob(db, profile, job.id);
  return {
    duplicate: true,
    blocked: false,
    match,
    job_id: job.id,
    application_id: app?.id ?? null,
    application_status: app?.status ?? null,
  };
}

function canonicalOrThrow(url: string): string {
  const canonical = canonicalUrl(url);
  if (canonical === null) throw new CliError("INVALID_URL", `not an http(s) URL: ${JSON.stringify(url)}`);
  return canonical;
}

/**
 * Known job with this URL (as its listing URL or as its apply URL, in any form the site uses for the
 * posting) or this dedupe key.
 */
export function findDuplicate(
  db: Db,
  profile: string,
  canonical: string,
  key: string | null,
  excludeJobId?: number,
): DuplicateAnswer | null {
  const keep = (job: Job | undefined) => (job && job.id !== excludeJobId ? job : undefined);
  const byUrl = keep(findJobByCanonicalUrl(db, profile, canonical));
  if (byUrl) return duplicateAnswer(db, profile, byUrl, "canonical_url");
  const [sameUrl] = jobsWithUrl(db, profile, canonical, excludeJobId);
  if (sameUrl !== undefined) return duplicateAnswer(db, profile, getJob(db, profile, sameUrl)!, "apply_url");
  const byKey = key === null ? undefined : keep(findJobByDedupeKey(db, profile, key));
  if (byKey) return duplicateAnswer(db, profile, byKey, "dedupe_key");
  return null;
}

/** RULES §5 blacklists that need no extraction: company (incl. current_employer), job URL, keyword. */
export function blacklistAnswer(data: ProfileData, input: CheckInput): BlockedAnswer | null {
  const results: FilterResult[] = [jobFilter([input.url], data.blacklist)];
  if (input.company?.trim()) results.unshift(companyFilter(input.company, data.profile, data.blacklist));
  if (input.title?.trim() || input.rawText?.trim()) {
    results.push(keywordFilter(input.title ?? null, input.rawText ?? null, data.blacklist));
  }
  const hit = results.find((r) => r.result === "fail");
  if (!hit) return null;
  return hit.detail === undefined
    ? { duplicate: false, blocked: true, code: hit.code }
    : { duplicate: false, blocked: true, code: hit.code, detail: hit.detail };
}

/** Duplicate and blacklist answer for any URL; with company + title the cross-site key is checked too. */
export function checkJob(db: Db, profile: string, data: ProfileData, input: CheckInput): CheckAnswer {
  const canonical = canonicalOrThrow(input.url);
  const key =
    input.company?.trim() && input.title?.trim()
      ? dedupeKey({ company: input.company, title: input.title, location: input.location ?? null })
      : null;
  return (
    findDuplicate(db, profile, canonical, key, input.excludeJobId) ??
    blacklistAnswer(data, input) ?? { duplicate: false, blocked: false }
  );
}

export interface AddJobInput {
  site: string;
  url: string;
  company: string;
  title: string;
  location?: string | null;
  rawText?: string | null;
  now?: Date;
}

export interface AddedAnswer {
  duplicate: false;
  blocked: false;
  job_id: number;
  application_id: number;
  application_status: "found";
  dedupe_key: string;
  canonical_url: string;
}

export type AddAnswer = DuplicateAnswer | BlockedAnswer | AddedAnswer;

function requireText(value: string, option: string): string {
  const v = value.trim();
  if (v === "") throw new CliError("INVALID_VALUE", `${option} must not be empty`);
  return v;
}

interface Listing {
  site: SiteKey;
  url: string;
  company: string;
  title: string;
  location: string | null;
  keys: JobKeys;
}

/** The posting as the site lists it, checked and with its keys. */
function readListing(input: Pick<AddJobInput, "site" | "url" | "company" | "title" | "location">): Listing {
  const site = checkSite(input.site);
  const company = requireText(input.company, "--company");
  const title = requireText(input.title, "--title");
  const location = input.location?.trim() ? input.location.trim() : null;
  const computed = jobKeys({ url: input.url, company, title, location });
  if (!computed.ok) throw new CliError("INVALID_URL", `not an http(s) URL: ${JSON.stringify(input.url)}`);
  return { site, url: input.url.trim(), company, title, location, keys: computed.keys };
}

/** The job and its application, status found, by the agent. Call it inside a transaction. */
function insertFound(db: Db, profile: string, listing: Listing, opts: { rawText?: string | null; now?: Date }): Application {
  const { keys } = listing;
  const job = insertJob(db, {
    profile,
    sourceSite: listing.site,
    url: listing.url,
    canonicalUrl: keys.canonicalUrl,
    company: listing.company,
    companyNorm: keys.companyNorm,
    title: listing.title,
    titleNorm: keys.titleNorm,
    location: listing.location,
    locationNorm: keys.locationNorm,
    rawText: opts.rawText ?? null,
    dedupeKey: keys.dedupeKey,
    discoveredAt: opts.now,
  });
  return insertApplication(db, { jobId: job.id, profile, status: "found", by: "agent", now: opts.now });
}

/**
 * Registers a posting: duplicate → blacklist → insert job + application (status found, by agent)
 * in one transaction. A concurrent insert of the same job ends as a duplicate answer.
 */
export function addJob(db: Db, profile: string, data: ProfileData, input: AddJobInput): AddAnswer {
  const listing = readListing(input);
  const { company, title, keys } = listing;

  const known = () => findDuplicate(db, profile, keys.canonicalUrl, keys.dedupeKey);
  const first = known();
  if (first) return first;
  const blocked = blacklistAnswer(data, { url: input.url, company, title, rawText: input.rawText ?? null });
  if (blocked) return blocked;

  try {
    return tx(db, () => {
      const again = known();
      if (again) return again;
      const app = insertFound(db, profile, listing, input);
      const added: AddedAnswer = {
        duplicate: false,
        blocked: false,
        job_id: app.jobId,
        application_id: app.id,
        application_status: "found",
        dedupe_key: keys.dedupeKey,
        canonical_url: keys.canonicalUrl,
      };
      return added;
    });
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    const raced = known();
    if (raced) return raced;
    throw err;
  }
}

// ---------------------------------------------------------------------------------------------
// applied-elsewhere

/** An item of an import file; the single command takes the same as options. */
const appliedItem = z.strictObject({
  site: z.string(),
  url: z.string(),
  company: z.string(),
  title: z.string(),
  location: z.string().nullish(),
  /** YYYY-MM-DD as the site shows it; missing or null when it shows none. */
  applied_at: z.string().nullish(),
});
export type AppliedElsewhereInput = z.infer<typeof appliedItem>;

export const MAX_IMPORT_ITEMS = 500;

export interface RecordedAnswer {
  recorded: true;
  /** It was already known that the owner applied; nothing changed, except a date that was missing. */
  already: boolean;
  job_id: number;
  application_id: number;
  application_status: ApplicationStatus;
  /** null: the job was not known before. */
  previous_status: ApplicationStatus | null;
  applied_at: string | null;
}

export type AppliedElsewhereAnswer = RecordedAnswer | ({ recorded: false } & BlockedAnswer);

function parseAppliedAt(raw: string | null | undefined, now: Date): Date | null {
  if (raw === null || raw === undefined) return null;
  const day = localDay(raw.trim(), DEFAULT_TIME_ZONE);
  if (!day) throw new CliError("INVALID_VALUE", `the applied date must be a real date like 2026-12-01, got ${JSON.stringify(raw)}`);
  if (day.start > now) throw new CliError("INVALID_VALUE", `the applied date ${raw} is in the future`);
  return day.start;
}

/** A list, search or form page stands for no job: every item recorded with it would be the same one. */
function requireJobPage(url: string): void {
  const known = URL.canParse(url) ? knownJobUrl(new URL(url)) : null;
  if (known && known.id === null && known.url === null) {
    throw new CliError("INVALID_URL", `this address names no job: ${JSON.stringify(url)}; give the posting's own address`);
  }
}

/**
 * Records a job the site itself shows as already applied to (RULES §5): from then on it counts as
 * sent, so its twins are stopped and its mails are found. It can only prevent applications: the one
 * status it writes is `applied`, which no event of the agent leaves towards a submit. A job JAT
 * worked on is refused (state machine), because there "Applied" may be JAT's own doing.
 *
 * A blacklisted company is not recorded: nothing is ever sent there, and the record would only make
 * its mails relevant. For the current employer those are the owner's work mails.
 */
export function recordAppliedElsewhere(
  db: Db,
  profile: string,
  data: ProfileData,
  input: AppliedElsewhereInput,
  now: Date = new Date(),
): AppliedElsewhereAnswer {
  const listing = readListing(input);
  requireJobPage(listing.url);
  const appliedAt = parseAppliedAt(input.applied_at, now);
  return cliTx(db, () => {
    const known = findDuplicate(db, profile, listing.keys.canonicalUrl, listing.keys.dedupeKey);
    const before = known ? getApplicationByJob(db, profile, known.job_id) : undefined;
    const event = { actor: "agent", kind: "applied_elsewhere" } as const;
    const answer = (app: Application, already: boolean): RecordedAnswer => ({
      recorded: true,
      already,
      job_id: app.jobId,
      application_id: app.id,
      application_status: app.status,
      previous_status: before?.status ?? null,
      applied_at: app.appliedElsewhereAt === null ? null : localDate(new Date(app.appliedElsewhereAt)),
    });

    if (before && acceptedOrThrow(before, event, checkTransition(db, profile, before, event)).noop) {
      const lacksDate = before.appliedElsewhereAt === null && listStatusEvents(db, profile, before.id).some((e) => e.reason === APPLIED_ELSEWHERE);
      if (!appliedAt || !lacksDate) return answer(before, true);
      updateApplication(db, profile, before.id, { appliedElsewhereAt: appliedAt }, now);
      const text = `Başvuru tarihi sonradan görüldü (${listing.site}): ${localDate(appliedAt)}`;
      return answer(appendApplicationNote(db, profile, before.id, { text, by: "agent" }, now), true);
    }

    const employer = companyFilter(listing.company, data.profile, data.blacklist);
    if (employer.result === "fail") {
      return { recorded: false, duplicate: false, blocked: true, code: employer.code, ...(employer.detail === undefined ? {} : { detail: employer.detail }) };
    }

    const app = before ?? insertFound(db, profile, listing, { now });
    transitionOrThrow(db, app, event, { now });
    closeBlockedItems(db, profile, app.id, "applied", now);
    if (appliedAt) updateApplication(db, profile, app.id, { appliedElsewhereAt: appliedAt }, now);
    const text = `${listing.site} bu ilanı zaten başvurulmuş gösterdi: ${listing.url}`;
    return answer(appendApplicationNote(db, profile, app.id, { text, by: "agent" }, now), false);
  });
}

export interface RefusedItem {
  /** Position in the file, from 1. */
  item: number;
  company: string | null;
  title: string | null;
  code: string;
  error: string;
}

/**
 * The owner's list of earlier applications. Every item stands alone: a bad one is refused and the
 * rest go on, so the same file can be given again. `known` is what already counts as sent, JAT's
 * own applications included: the site lists those too.
 */
export function importAppliedElsewhere(db: Db, profile: string, data: ProfileData, text: string, now: Date = new Date()) {
  let items: unknown;
  try {
    items = JSON.parse(text);
  } catch (err) {
    throw new CliError("INVALID_JSON", `--file is not valid JSON: ${(err as Error).message}`);
  }
  if (!Array.isArray(items)) throw new CliError("INVALID_JSON", "--file must hold a JSON array of {site, url, company, title, location?, applied_at?}");
  if (items.length > MAX_IMPORT_ITEMS) {
    throw new CliError("INVALID_VALUE", `--file holds ${items.length} items, the limit is ${MAX_IMPORT_ITEMS}`);
  }

  const summary = { total: items.length, added: 0, known: 0, refused: 0, refused_items: [] as RefusedItem[] };
  items.forEach((raw: unknown, i) => {
    const fields = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
    const shown = (v: unknown) => (typeof v === "string" ? v : null);
    const refuse = (code: string, error: string) => {
      summary.refused++;
      summary.refused_items.push({ item: i + 1, company: shown(fields.company), title: shown(fields.title), code, error });
    };
    const parsed = appliedItem.safeParse(raw);
    if (!parsed.success) {
      return refuse("INVALID_ITEM", parsed.error.issues.map((issue) => `${issue.path.join(".") || "item"}: ${issue.message}`).join("; "));
    }
    try {
      const r = recordAppliedElsewhere(db, profile, data, parsed.data, now);
      if (!r.recorded) refuse(r.code, "the company is blacklisted or the current employer; not recorded");
      else if (r.already) summary.known++;
      else summary.added++;
    } catch (err) {
      if (!(err instanceof CliError)) throw err;
      if (err.code === "ALREADY_APPLIED") summary.known++;
      else refuse(err.code, err.message);
    }
  });
  return summary;
}

// ---------------------------------------------------------------------------------------------
// Commands

interface AppliedOptions {
  site: string;
  url: string;
  company: string;
  title: string;
  location?: string;
  appliedAt?: string;
}

interface AddOptions {
  site: string;
  url: string;
  company: string;
  title: string;
  location?: string;
  rawTextFile?: string;
}

interface CheckOptions {
  url: string;
  company?: string;
  title?: string;
  location?: string;
}

export function register(program: Command): void {
  const job = program.command("job").description("Register postings found in the browser; duplicate and blacklist answers.");

  job
    .command("add")
    .description(
      "Register a posting. Answers {duplicate:true,…} if the URL or the company+title+city key is known, " +
        "{blocked:true, code} if blacklisted, else inserts it (status found) → {job_id, application_id}.",
    )
    .argument("<profile>", "profile name")
    .requiredOption("--site <site>", `where it was found: ${ALL_SITE_KEYS.join(", ")}`)
    .requiredOption("--url <url>", "posting URL (http/https)")
    .requiredOption("--company <company>", "company name as shown")
    .requiredOption("--title <title>", "job title as shown")
    .option("--location <location>", 'location as shown, e.g. "Istanbul, Türkiye (Hybrid)"')
    .option("--raw-text-file <path>", "UTF-8 file with the posting text (stored; checked for blacklisted keywords)")
    .action((profile: string, opts: AddOptions) =>
      profileAction(() => {
        const data = loadProfileOrThrow(profile);
        const rawText = opts.rawTextFile ? readInputFile(opts.rawTextFile, "--raw-text-file") : null;
        printJson(
          addJob(getDb(), profile, data, {
            site: opts.site,
            url: opts.url,
            company: opts.company,
            title: opts.title,
            location: opts.location ?? null,
            rawText,
          }),
        );
      }),
    );

  job
    .command("check")
    .description(
      "Duplicate and blacklist check for any URL (e.g. an ATS apply URL found later) without inserting. " +
        "With --company and --title the cross-site key and the company blacklist are checked too.",
    )
    .argument("<profile>", "profile name")
    .requiredOption("--url <url>", "URL to check (http/https)")
    .option("--company <company>", "company name, for the company blacklist and the duplicate key")
    .option("--title <title>", "job title, for the duplicate key and keywords")
    .option("--location <location>", "location, for the duplicate key")
    .action((profile: string, opts: CheckOptions) =>
      profileAction(() => {
        const data = loadProfileOrThrow(profile);
        printJson(
          checkJob(getDb(), profile, data, {
            url: opts.url,
            company: opts.company ?? null,
            title: opts.title ?? null,
            location: opts.location ?? null,
          }),
        );
      }),
    );

  job
    .command("applied-elsewhere")
    .description(
      "Record a job the SITE shows as already applied to (\"Applied\", \"Başvuruldu\") and JAT did not send → {recorded, already, application_id, …}. " +
        "It counts as sent for duplicates and mail, never for the daily limits. Only for what the site displays, never for what the owner says in chat. " +
        "Refused for a job JAT worked on (ALREADY_APPLIED, USER_DECISION_REQUIRED). Repeating it changes nothing.",
    )
    .argument("<profile>", "profile name")
    .requiredOption("--site <site>", `the site that shows it: ${ALL_SITE_KEYS.join(", ")}`)
    .requiredOption("--url <url>", "the posting's own URL (http/https), not the list it was seen in")
    .requiredOption("--company <company>", "company name as shown")
    .requiredOption("--title <title>", "job title as shown")
    .option("--location <location>", "location as shown; without it a twin elsewhere goes to the queue instead of being skipped")
    .option("--applied-at <date>", "YYYY-MM-DD, when the site shows when; leave it out otherwise")
    .action((profile: string, opts: AppliedOptions) =>
      profileAction(() => {
        const { appliedAt, ...listing } = opts;
        printJson(recordAppliedElsewhere(getDb(), profile, loadProfileOrThrow(profile), { ...listing, applied_at: appliedAt ?? null }));
      }),
    );

  job
    .command("import-applied")
    .description(
      "applied-elsewhere for a list: a JSON array of {site, url, company, title, location?, applied_at?} → {total, added, known, refused, refused_items}. " +
        "A bad item does not stop the others; the same file can be given again.",
    )
    .argument("<profile>", "profile name")
    .requiredOption("--file <path>", `UTF-8 JSON file, at most ${MAX_IMPORT_ITEMS} items`)
    .action((profile: string, opts: { file: string }) =>
      profileAction(() => {
        printJson(importAppliedElsewhere(getDb(), profile, loadProfileOrThrow(profile), readInputFile(opts.file, "--file")));
      }),
    );
}
