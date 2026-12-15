import { matchKey } from "@/core/text";

/**
 * Remote region codes → member countries (ISO 3166-1 alpha-2), for RULES §3.3 "remote limited
 * to a country or region and no work authorization there → skip".
 *
 * A region has definite members and, where hiring practice differs, ambiguous members (Turkey in
 * "Europe"): an ambiguous match is `unknown`, so the job is queued instead of guessed.
 */

const EU = ["AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE"];
const EEA = [...EU, "IS", "LI", "NO"];
const EUROPE = [...EEA, "GB", "CH", "AD", "MC", "SM", "VA", "AL", "BA", "ME", "MK", "RS", "XK", "MD", "UA", "BY"];
const EUROPE_AMBIGUOUS = ["TR", "RU", "GE", "AM", "AZ"];
const MIDDLE_EAST = ["TR", "AE", "SA", "QA", "KW", "BH", "OM", "IL", "JO", "LB", "IQ", "IR", "SY", "YE", "PS", "CY"];
const NORTH_AFRICA = ["DZ", "EG", "LY", "MA", "TN"];
const AFRICA = [
  ...NORTH_AFRICA,
  "AO", "BJ", "BW", "BF", "BI", "CV", "CM", "CF", "TD", "KM", "CG", "CD", "CI", "DJ", "GQ", "ER", "SZ", "ET", "GA", "GM",
  "GH", "GN", "GW", "KE", "LS", "LR", "MG", "MW", "ML", "MR", "MU", "MZ", "NA", "NE", "NG", "RW", "ST", "SN", "SC", "SL",
  "SO", "ZA", "SS", "SD", "TZ", "TG", "UG", "ZM", "ZW",
];
const NORTH_AMERICA = ["US", "CA"];
const LATAM = ["MX", "GT", "BZ", "HN", "SV", "NI", "CR", "PA", "CU", "DO", "HT", "PR", "CO", "VE", "EC", "PE", "BO", "BR", "PY", "UY", "AR", "CL", "GY", "SR"];
const APAC = ["AU", "NZ", "JP", "KR", "CN", "HK", "TW", "SG", "MY", "TH", "VN", "PH", "ID", "IN", "PK", "BD", "LK", "NP", "KH", "LA", "MM", "MN", "BN", "FJ", "PG"];

interface Region {
  members: readonly string[];
  ambiguous?: readonly string[];
}

const GLOBAL_CODES = new Set(["GLOBAL", "WORLDWIDE", "WORLD", "ANYWHERE", "ANY"]);

/** Region codes in normalized form (upper case, words joined by "_"). */
export const REGIONS: Record<string, Region> = {
  EU: { members: EU },
  EUROPEAN_UNION: { members: EU },
  EEA: { members: EEA },
  EUROPE: { members: EUROPE, ambiguous: EUROPE_AMBIGUOUS },
  EMEA: { members: [...EUROPE, ...EUROPE_AMBIGUOUS, ...MIDDLE_EAST, ...AFRICA] },
  MENA: { members: [...MIDDLE_EAST.filter((c) => c !== "TR"), ...NORTH_AFRICA], ambiguous: ["TR"] },
  MIDDLE_EAST: { members: MIDDLE_EAST },
  AFRICA: { members: AFRICA },
  DACH: { members: ["DE", "AT", "CH"] },
  NORDICS: { members: ["DK", "FI", "IS", "NO", "SE"] },
  BENELUX: { members: ["BE", "NL", "LU"] },
  UK: { members: ["GB"] },
  NA: { members: NORTH_AMERICA, ambiguous: ["MX"] },
  NORTH_AMERICA: { members: NORTH_AMERICA, ambiguous: ["MX"] },
  LATAM: { members: LATAM },
  LATIN_AMERICA: { members: LATAM },
  AMERICAS: { members: [...NORTH_AMERICA, ...LATAM] },
  APAC: { members: APAC },
  ASIA_PACIFIC: { members: APAC },
};

export type RegionAccess = "yes" | "no" | "unknown";

/** "North America" → "NORTH_AMERICA", "eu" → "EU". */
export function regionKey(code: string): string {
  return matchKey(code).toUpperCase().replace(/ /g, "_");
}

/**
 * May someone authorized in `authorized` countries work in this region code?
 * `countryOf` resolves country names ("Turkey") that the agent wrote instead of a code.
 */
export function regionAccess(
  code: string,
  authorized: readonly string[],
  countryOf: (name: string) => string | null,
): RegionAccess {
  const key = regionKey(code);
  if (key === "") return "unknown";
  if (GLOBAL_CODES.has(key)) return "yes";
  const region = REGIONS[key];
  if (region) {
    if (authorized.some((c) => region.members.includes(c))) return "yes";
    if (authorized.some((c) => region.ambiguous?.includes(c))) return "unknown";
    return "no";
  }
  const country = /^[A-Z]{2}$/.test(key) ? key : countryOf(code);
  if (!country) return "unknown";
  return authorized.includes(country) ? "yes" : "no";
}

/** The countries of a region code or country ("EU", "DE", "Germany"); null when it has no limit or is not known. */
export function regionCountries(code: string, countryOf: (name: string) => string | null): readonly string[] | null {
  const key = regionKey(code);
  const region = REGIONS[key];
  if (region) return [...region.members, ...(region.ambiguous ?? [])];
  const country = GLOBAL_CODES.has(key) ? null : /^[A-Z]{2}$/.test(key) ? key : countryOf(code);
  return country ? [country] : null;
}

/** Combines the codes of one posting: any "yes" wins, then any "unknown", else "no". [] = no limit. */
export function regionsAccess(
  codes: readonly string[],
  authorized: readonly string[],
  countryOf: (name: string) => string | null,
): RegionAccess {
  if (codes.length === 0) return "yes";
  const results = codes.map((c) => regionAccess(c, authorized, countryOf));
  if (results.includes("yes")) return "yes";
  if (results.includes("unknown")) return "unknown";
  return "no";
}
