import { foldText, matchKey } from "@/core/text";

/**
 * Normalized keys for companies, titles and URLs (RULES §5). Used for the jobs table columns
 * (company_norm, title_norm, canonical_url), the dedupe key and blacklist matching.
 */

/**
 * Legal-form and boilerplate suffixes dropped from the END of a company name (RULES §5: "A.Ş.",
 * "Ltd.", "Inc.", "Teknoloji", case). Written in company-key form: folded, dots removed, other
 * punctuation as spaces. Multi-word entries are matched as whole word sequences. Kept short on
 * purpose: every entry merges names that differ only by it ("Acme Yazılım" = "Acme").
 */
export const COMPANY_SUFFIXES: readonly string[] = [
  // Turkish legal forms and their usual companions
  "as",
  "a s",
  "anonim sirketi",
  "anonim",
  "ltd sti",
  "ltd",
  "sti",
  "limited sirketi",
  "limited",
  "sirketi",
  "sanayi ve ticaret",
  "san ve tic",
  "ticaret",
  "tic",
  "sanayi",
  "san",
  // Turkish boilerplate business words
  "teknoloji",
  "teknolojileri",
  "yazilim",
  "bilisim",
  // English and European legal forms
  "inc",
  "incorporated",
  "llc",
  "corp",
  "corporation",
  "co",
  "company",
  "plc",
  "gmbh",
  "ag",
  "bv",
  "b v",
  "nv",
  "sa",
  "sas",
  "sarl",
  "srl",
  "spa",
  "oy",
  "ab",
  "aps",
  "pty",
  "pte",
  "kft",
  "sp z oo",
  // English boilerplate business words
  "technology",
  "technologies",
  "software",
];

const SUFFIX_TOKENS: readonly string[][] = [...COMPANY_SUFFIXES]
  .map((s) => s.split(" "))
  .sort((a, b) => b.length - a.length);

function companyTokens(name: string): string[] {
  return foldText(name)
    .replace(/\./g, "")
    .replace(/[^\p{L}\p{N}&+]+/gu, " ")
    .trim()
    .split(" ")
    .filter((t) => t !== "");
}

function endsWith(tokens: string[], suffix: string[]): boolean {
  if (suffix.length >= tokens.length) return false;
  return suffix.every((t, i) => tokens[tokens.length - suffix.length + i] === t);
}

/**
 * "X Teknoloji A.Ş." → "x", "Yazılım Ltd. Şti." → "yazilim" (first word kept), "ACME, Inc." → "acme".
 * Suffixes are removed repeatedly from the end; the first word is never removed.
 */
export function normalizeCompany(name: string): string {
  const tokens = companyTokens(name);
  let changed = true;
  while (changed) {
    changed = false;
    for (const suffix of SUFFIX_TOKENS) {
      if (endsWith(tokens, suffix)) {
        tokens.splice(tokens.length - suffix.length, suffix.length);
        changed = true;
        break;
      }
    }
  }
  return tokens.join(" ");
}

/** Parenthesised parts of a title that carry work type or gender boilerplate, not the role. */
const TITLE_NOISE = new Set([
  "remote",
  "hybrid",
  "onsite",
  "on site",
  "office",
  "uzaktan",
  "hibrit",
  "ofis",
  "ofisten",
  "m w d",
  "m f d",
  "f m d",
  "w m d",
  "m f x",
  "all genders",
  "k e",
  "e k",
]);

const TITLE_ABBREVIATIONS: Record<string, string> = { sr: "senior", jr: "junior" };

/**
 * "Sr. Backend Developer (Hybrid)" → "senior backend developer". Parentheses that name a
 * technology ("(Java)") are kept: they tell two openings of the same company apart.
 */
export function normalizeTitle(title: string): string {
  const withoutNoise = title.replace(/[([]([^)\]]*)[)\]]/g, (whole, inner: string) =>
    TITLE_NOISE.has(matchKey(inner)) ? " " : ` ${inner} `,
  );
  return matchKey(withoutNoise)
    .split(" ")
    .map((t) => TITLE_ABBREVIATIONS[t] ?? t)
    .join(" ");
}

/** Query parameters that only track the click, matched case-insensitively. utm_* is a prefix rule. */
export const TRACKING_PARAMS: readonly string[] = [
  "refid",
  "trk",
  "trkinfo",
  "trackingid",
  "gclid",
  "gbraid",
  "wbraid",
  "fbclid",
  "msclkid",
  "dclid",
  "yclid",
  "mc_cid",
  "mc_eid",
  "_hsenc",
  "_hsmi",
  "gh_src",
  "lever-source",
  "lever-origin",
  "ebp",
  "lipi",
  "originalsubdomain",
];

/** Sites whose job identity is a known query parameter: every other parameter is dropped. */
const HOST_KEEP_PARAMS: Record<string, readonly string[]> = {
  "linkedin.com": ["currentjobid"],
  "indeed.com": ["jk", "vjk"],
};

function siteOf(host: string): string | undefined {
  return Object.keys(HOST_KEEP_PARAMS).find((site) => host === site || host.endsWith(`.${site}`));
}

/**
 * Canonical form of a job URL, or null when it is not an http(s) URL.
 * - https, lower-case host without "www.", LinkedIn country subdomains folded to linkedin.com
 * - fragment, tracking parameters (utm_*, refId, trk, gclid, …) and a trailing slash removed
 * - remaining parameters sorted; the path keeps its case (ids are case-sensitive)
 */
export function canonicalUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;

  let host = url.hostname.toLowerCase().replace(/^www\./, "");
  const site = siteOf(host);
  if (site === "linkedin.com") host = "linkedin.com";

  const keep = site ? HOST_KEEP_PARAMS[site] : undefined;
  const params = [...url.searchParams.entries()].filter(([key]) => {
    const k = key.toLowerCase();
    if (keep) return keep.includes(k);
    return !k.startsWith("utm_") && !TRACKING_PARAMS.includes(k);
  });
  params.sort(([a, av], [b, bv]) => (a === b ? av.localeCompare(bv) : a.localeCompare(b)));
  const query = params.length ? `?${new URLSearchParams(params).toString()}` : "";

  const path = url.pathname.replace(/\/+$/, "");
  const port = url.port ? `:${url.port}` : "";
  return `https://${host}${port}${path}${query}`;
}
