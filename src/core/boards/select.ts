import type { Profile } from "@/core/profile/schema";
import { countryFromName, locationCountries } from "@/core/rules/location";
import { regionAccess, type RegionAccess } from "@/core/rules/regions";
import { roleFilter } from "@/core/rules/role";
import { seniorityFilter } from "@/core/rules/seniority";
import { matchKey } from "@/core/text";
import type { BoardPosting } from "./boards";

/**
 * Which postings of a board are worth reading, from the title and the listed places only. This is
 * a first sieve, not the decision: what stays is read, recorded and decided by `eval save`. So a
 * posting is dropped only for what the list says clearly, and doubt keeps it.
 */

export type PlaceFit =
  /** An office in one of the owner's countries. */
  | "onsite"
  /** Remote, and the listed region includes the owner. */
  | "remote"
  /** Remote, but the list does not say from where, or it is a matter of definition ("Europe"). */
  | "remote_unclear"
  /** The list names no country we recognise ("Hybrid", "HQ", a small town). */
  | "unknown"
  /** An office abroad; only for owners who would move. */
  | "relocation";

const REMOTE_WORDS = /\b(?:remote|home based|work from home|wfh|uzaktan|distributed)\b/g;
const GLOBAL_WORDS = /\b(?:anywhere|worldwide|global|globally)\b/;
const REGION_WORDS = /\b(?:emea|europe|european union|eu|eea|mena|middle east|apac|latam|latin america|americas|north america)\b/;
/** The text opens the job wider than the listed countries ("can be executed globally"). */
const OPEN_TEXT =
  /\b(?:anywhere (?:between|worldwide|globally|in (?:the world|europe|emea))|(?:executed|hire|hiring|work|working|based) (?:globally|worldwide)|remote worldwide|worldwide remote)\b/;

/** English and Turkish names of every country; the rules' own table has only the common ones. */
const COUNTRIES = new Map<string, string>();
for (const language of ["en", "tr"]) {
  const names = new Intl.DisplayNames([language], { type: "region", fallback: "none" });
  for (let a = 65; a <= 90; a++) {
    for (let b = 65; b <= 90; b++) {
      const code = String.fromCharCode(a, b);
      const name = names.of(code);
      // "Georgia" is a US state as well.
      if (name && code !== "GE") COUNTRIES.set(matchKey(name), code);
    }
  }
}
COUNTRIES.set("korea", "KR").set("hong kong", "HK");

function countriesOf(place: string): string[] {
  const named = locationCountries(place);
  if (named.length > 0) return named;
  return place.split(/[,;/|()·•]| [-–—] /).flatMap((part) => COUNTRIES.get(matchKey(part)) ?? []);
}

/** Whether the owner may work from the parts of a place: "Remote - EMEA" → [yes], "Dublin" → [no], "Remote" and "HQ" → []. */
function accesses(place: string, authorized: readonly string[]): RegionAccess[] {
  const out: RegionAccess[] = [];
  for (const part of place.split(/[,;/|()·•]| [-–—] /)) {
    const key = matchKey(part).replace(REMOTE_WORDS, " ").trim();
    const countries = countriesOf(key);
    if (countries.length > 0) out.push(countries.some((c) => authorized.includes(c)) ? "yes" : "no");
    else if (GLOBAL_WORDS.test(key)) out.push("yes");
    else {
      const region = REGION_WORDS.exec(key)?.[0];
      if (region) out.push(regionAccess(region, authorized, countryFromName));
    }
  }
  return out;
}

const saysRemote = (key: string) => key.replace(REMOTE_WORDS, "") !== key || GLOBAL_WORDS.test(key) || REGION_WORDS.test(key);
/** Nothing but "Remote": the list names no place at all. */
const onlyRemote = (key: string) => key.replace(REMOTE_WORDS, " ").trim() === "";

/** null: the listed places rule the job out for this profile. */
export function placeFit(posting: Pick<BoardPosting, "places" | "remote" | "text">, profile: Profile): PlaceFit | null {
  const { location, work_authorization: authorized } = profile;
  const keys = posting.places.map(matchKey);
  const remote = posting.remote === true || keys.some(saysRemote);
  const countries = posting.places.flatMap(countriesOf);

  if (countries.some((c) => location.onsite_countries.includes(c))) {
    return remote && location.remote !== "none" ? "remote" : "onsite";
  }
  if (remote) {
    if (location.remote === "none") return null;
    const found = posting.places.flatMap((p) => accesses(p, authorized));
    if (found.includes("yes")) return "remote";
    if (found.includes("unknown") || keys.every(onlyRemote)) return "remote_unclear";
    if (posting.text !== null && OPEN_TEXT.test(matchKey(posting.text))) return "remote_unclear";
    return found.length === 0 ? "unknown" : null;
  }
  if (countries.length === 0) return "unknown";
  return location.relocation ? "relocation" : null;
}

export type SieveResult =
  | { keep: true; role: "primary" | "secondary"; fit: PlaceFit }
  | { keep: false; why: "role" | "seniority" | "location" };

export function sieve(posting: BoardPosting, profile: Profile): SieveResult {
  const role = roleFilter({ title: posting.title, role_family: null }, profile);
  if (role.result !== "pass") return { keep: false, why: "role" };
  const seniority = seniorityFilter({ title: posting.title, required_years_min: null, required_years_max: null, seniority_label: null }, profile);
  if (seniority.result === "fail") return { keep: false, why: "seniority" };
  const fit = placeFit(posting, profile);
  if (fit === null) return { keep: false, why: "location" };
  return { keep: true, role: role.code === "ROLE_PRIMARY" ? "primary" : "secondary", fit };
}

export interface Candidate {
  posting: BoardPosting;
  role: "primary" | "secondary";
  fit: PlaceFit;
}

const FIT_ORDER: Record<PlaceFit, number> = { onsite: 0, remote: 0, remote_unclear: 1, unknown: 2, relocation: 3 };

/** Surest place first, then the owner's main roles, then the newest. */
export function rank(candidates: readonly Candidate[]): Candidate[] {
  return [...candidates].sort(
    (a, b) =>
      FIT_ORDER[a.fit] - FIT_ORDER[b.fit] ||
      Number(a.role === "secondary") - Number(b.role === "secondary") ||
      (b.posting.published_at ?? "").localeCompare(a.posting.published_at ?? "") ||
      a.posting.url.localeCompare(b.posting.url),
  );
}
