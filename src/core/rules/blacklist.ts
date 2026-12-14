import type { Blacklist, Profile } from "@/core/profile/schema";
import { containsPhrase, foldText } from "@/core/text";
import { fail, type FilterResult, pass, unknown } from "./codes";
import { canonicalUrl, normalizeCompany } from "./normalize";

/**
 * Blacklists (RULES §5).
 * - company: blacklist.companies plus profile.current_employer (unless "none"). An entry matches
 *   the same normalized name or a longer name that starts with the entry's words ("Garanti"
 *   blocks "Garanti BBVA Teknoloji"), so an employer's group companies are blocked too.
 * - job: by canonical URL, the listing URL or the apply URL. A rejection blocks only that job;
 *   other jobs of the same company still pass.
 * - keyword: whole-word, Turkish-aware match in the title and the raw posting text; an entry
 *   ending in "*" matches as a word prefix ("staj*" → "Stajyer").
 */

function companyMatches(entry: string, companyNorm: string): boolean {
  const e = normalizeCompany(entry);
  if (e === "" || companyNorm === "") return false;
  return companyNorm === e || companyNorm.startsWith(`${e} `);
}

/** True when current_employer names a company ("none", empty → no employer). */
export function hasEmployer(profile: Pick<Profile, "current_employer">): boolean {
  const v = foldText(profile.current_employer);
  return v !== "" && v !== "none";
}

export function companyFilter(company: string | null, profile: Profile, blacklist: Blacklist): FilterResult {
  if (company === null || company.trim() === "") return unknown("company", "COMPANY_UNKNOWN");
  const norm = normalizeCompany(company);
  if (hasEmployer(profile) && companyMatches(profile.current_employer, norm)) {
    return fail("company", "CURRENT_EMPLOYER", profile.current_employer);
  }
  const hit = blacklist.companies.find((entry) => companyMatches(entry, norm));
  return hit === undefined ? pass("company", "COMPANY_OK") : fail("company", "COMPANY_BLACKLISTED", hit);
}

/** urls: the listing URL and the apply URL, whichever are known. */
export function jobFilter(urls: readonly (string | null | undefined)[], blacklist: Blacklist): FilterResult {
  const mine = new Set(urls.flatMap((u) => (u ? [canonicalUrl(u) ?? u.trim()] : [])));
  const hit = blacklist.jobs.find((entry) => mine.has(canonicalUrl(entry.url) ?? entry.url.trim()));
  return hit === undefined ? pass("job", "JOB_OK") : fail("job", "JOB_BLACKLISTED", hit.reason ?? hit.url);
}

export function keywordFilter(title: string | null, rawText: string | null, blacklist: Blacklist): FilterResult {
  const texts = [title, rawText].filter((t): t is string => t !== null && t.trim() !== "");
  if (texts.length === 0) return unknown("keyword", "KEYWORD_UNKNOWN");
  const hit = blacklist.keywords.find((kw) => texts.some((t) => containsPhrase(t, kw)));
  return hit === undefined ? pass("keyword", "KEYWORD_OK") : fail("keyword", "KEYWORD_BLACKLISTED", hit);
}
