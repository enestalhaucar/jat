import { readFileSync, statSync } from "node:fs";
import type { Command } from "commander";
import { CliError, printJson } from "@/cli/output";
import { profileAction } from "@/cli/commands/profile";
import type { ProfileData } from "@/core/profile/schema";
import { companyFilter, jobFilter, keywordFilter } from "@/core/rules/blacklist";
import type { FilterResult, ReasonCode } from "@/core/rules/codes";
import { dedupeKey, type JobKeys, jobKeys } from "@/core/rules/dedupe";
import { canonicalUrl } from "@/core/rules/normalize";
import type { ApplicationStatus } from "@/core/status-values";
import { jobsWithUrl } from "@/io/applications/duplicates";
import { getDb } from "@/io/db/client";
import {
  type Db,
  findJobByCanonicalUrl,
  findJobByDedupeKey,
  getApplicationByJob,
  getJob,
  insertApplication,
  insertJob,
  isUniqueViolation,
  type Job,
  tx,
} from "@/io/db/repo";
import { loadProfileOrThrow } from "@/io/profile/load";

/**
 * `jat job add` / `jat job check` (plan P9a): the agent registers a posting found in the browser
 * and gets the duplicate (RULES §5, across sites) and blacklist answers immediately.
 *
 * Order of the answers: duplicate first (the job is already known, whatever its blacklist state),
 * then blacklist (company incl. current_employer, job URL, keyword), then insert.
 * A duplicate or blocked answer is a normal result (exit 0), not an error.
 */

/** Site keys: limits.per_site_per_day keys, SITE_KEYS or an ATS name ("greenhouse"). */
export const SITE_RE = /^[a-z0-9][a-z0-9_.-]{0,63}$/;
/** Raw posting text and extraction files larger than this are refused (FILE_TOO_LARGE). */
export const MAX_INPUT_FILE_BYTES = 1024 * 1024;

export function checkSite(raw: string): string {
  const site = raw.trim().toLowerCase();
  if (!SITE_RE.test(site)) {
    throw new CliError("INVALID_SITE", `invalid site ${JSON.stringify(raw)}: use a key like linkedin, indeed, greenhouse`);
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

/**
 * Registers a posting: duplicate → blacklist → insert job + application (status found, by agent)
 * in one transaction. A concurrent insert of the same job ends as a duplicate answer.
 */
export function addJob(db: Db, profile: string, data: ProfileData, input: AddJobInput): AddAnswer {
  const site = checkSite(input.site);
  const company = requireText(input.company, "--company");
  const title = requireText(input.title, "--title");
  const location = input.location?.trim() ? input.location.trim() : null;
  const computed = jobKeys({ url: input.url, company, title, location });
  if (!computed.ok) throw new CliError("INVALID_URL", `not an http(s) URL: ${JSON.stringify(input.url)}`);
  const keys: JobKeys = computed.keys;

  const known = () => findDuplicate(db, profile, keys.canonicalUrl, keys.dedupeKey);
  const first = known();
  if (first) return first;
  const blocked = blacklistAnswer(data, { url: input.url, company, title, rawText: input.rawText ?? null });
  if (blocked) return blocked;

  try {
    return tx(db, () => {
      const again = known();
      if (again) return again;
      const job = insertJob(db, {
        profile,
        sourceSite: site,
        url: input.url.trim(),
        canonicalUrl: keys.canonicalUrl,
        company,
        companyNorm: keys.companyNorm,
        title,
        titleNorm: keys.titleNorm,
        location,
        locationNorm: keys.locationNorm,
        rawText: input.rawText ?? null,
        dedupeKey: keys.dedupeKey,
        discoveredAt: input.now,
      });
      const app = insertApplication(db, { jobId: job.id, profile, status: "found", by: "agent", now: input.now });
      const added: AddedAnswer = {
        duplicate: false,
        blocked: false,
        job_id: job.id,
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
    .requiredOption("--site <site>", "where it was found: linkedin, indeed, glassdoor, kariyer_net, greenhouse, …")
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
}
