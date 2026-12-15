import type { ExtractedJob, RemoteType } from "@/core/job/extracted";
import type { Profile } from "@/core/profile/schema";
import { matchKey } from "@/core/text";
import { fail, type FilterResult, pass, unknown } from "./codes";
import { regionsAccess } from "./regions";

/**
 * Location normalization and the location filter (RULES §3.3).
 *
 * "Istanbul, Türkiye (Hybrid)" and "İstanbul" both become city "istanbul", country "TR".
 * Parenthesised work types are read and dropped; cities and countries are matched after
 * Turkish-aware folding against the alias tables below.
 */

/** [canonical city, ISO-2 country, extra aliases in matchKey form]. */
const CITIES: readonly (readonly [string, string, ...string[]])[] = [
  ["istanbul", "TR", "ist", "istanbul avrupa", "istanbul anadolu", "istanbul avrupa yakasi", "istanbul anadolu yakasi", "istanbul european side", "istanbul asian side", "istanbul europe", "istanbul asia"],
  ["ankara", "TR"],
  ["izmir", "TR"],
  ["bursa", "TR"],
  ["antalya", "TR"],
  ["kocaeli", "TR", "izmit", "gebze"],
  ["konya", "TR"],
  ["adana", "TR"],
  ["eskisehir", "TR"],
  ["kayseri", "TR"],
  ["mersin", "TR"],
  ["gaziantep", "TR"],
  ["samsun", "TR"],
  ["trabzon", "TR"],
  ["sakarya", "TR"],
  ["tekirdag", "TR"],
  ["denizli", "TR"],
  ["manisa", "TR"],
  ["mugla", "TR"],
  ["edirne", "TR"],
  ["london", "GB"],
  ["manchester", "GB"],
  ["berlin", "DE"],
  ["munich", "DE", "munchen"],
  ["hamburg", "DE"],
  ["frankfurt", "DE", "frankfurt am main"],
  ["amsterdam", "NL"],
  ["rotterdam", "NL"],
  ["dublin", "IE"],
  ["paris", "FR"],
  ["madrid", "ES"],
  ["barcelona", "ES"],
  ["lisbon", "PT", "lisboa"],
  ["warsaw", "PL", "warszawa"],
  ["krakow", "PL"],
  ["prague", "CZ", "praha"],
  ["vienna", "AT", "wien"],
  ["zurich", "CH"],
  ["stockholm", "SE"],
  ["copenhagen", "DK"],
  ["oslo", "NO"],
  ["helsinki", "FI"],
  ["tallinn", "EE"],
  ["brussels", "BE"],
  ["milan", "IT", "milano"],
  ["rome", "IT", "roma"],
  ["athens", "GR"],
  ["sofia", "BG"],
  ["bucharest", "RO"],
  ["budapest", "HU"],
  ["belgrade", "RS"],
  ["kyiv", "UA", "kiev"],
  ["nicosia", "CY", "lefkosa"],
  ["baku", "AZ"],
  ["tbilisi", "GE"],
  ["dubai", "AE"],
  ["abu dhabi", "AE"],
  ["doha", "QA"],
  ["riyadh", "SA"],
  ["tel aviv", "IL"],
  ["new york", "US", "new york city", "nyc"],
  ["san francisco", "US"],
  ["seattle", "US"],
  ["austin", "US"],
  ["boston", "US"],
  ["chicago", "US"],
  ["los angeles", "US"],
  ["toronto", "CA"],
  ["vancouver", "CA"],
  ["montreal", "CA"],
  ["singapore", "SG"],
  ["tokyo", "JP"],
  ["sydney", "AU"],
];

/** Country names and unambiguous codes (matchKey form) → ISO-2. */
const COUNTRY_NAMES: Record<string, string> = {
  turkiye: "TR", turkey: "TR", turkei: "TR", tr: "TR", "republic of turkiye": "TR",
  "united states": "US", "united states of america": "US", usa: "US", us: "US", "u s": "US", "u s a": "US", america: "US", abd: "US",
  "united kingdom": "GB", uk: "GB", gb: "GB", "great britain": "GB", britain: "GB", england: "GB", scotland: "GB", wales: "GB", ingiltere: "GB",
  germany: "DE", deutschland: "DE", almanya: "DE",
  netherlands: "NL", "the netherlands": "NL", holland: "NL", hollanda: "NL", nl: "NL",
  ireland: "IE", irlanda: "IE", ie: "IE",
  france: "FR", fransa: "FR", fr: "FR",
  spain: "ES", ispanya: "ES", espana: "ES", es: "ES",
  portugal: "PT", portekiz: "PT", pt: "PT",
  poland: "PL", polonya: "PL", polska: "PL", pl: "PL",
  italy: "IT", italya: "IT", italia: "IT", it: "IT",
  sweden: "SE", isvec: "SE", se: "SE",
  denmark: "DK", danimarka: "DK", dk: "DK",
  norway: "NO", norvec: "NO",
  finland: "FI", finlandiya: "FI", fi: "FI",
  estonia: "EE", estonya: "EE", ee: "EE",
  switzerland: "CH", isvicre: "CH", schweiz: "CH", ch: "CH",
  austria: "AT", avusturya: "AT", osterreich: "AT", at: "AT",
  belgium: "BE", belcika: "BE", be: "BE",
  "czech republic": "CZ", czechia: "CZ", cekya: "CZ", cz: "CZ",
  greece: "GR", yunanistan: "GR", gr: "GR",
  romania: "RO", romanya: "RO", ro: "RO",
  bulgaria: "BG", bulgaristan: "BG", bg: "BG",
  hungary: "HU", macaristan: "HU", hu: "HU",
  serbia: "RS", sirbistan: "RS", rs: "RS",
  ukraine: "UA", ukrayna: "UA", ua: "UA",
  luxembourg: "LU", luksemburg: "LU", lu: "LU",
  cyprus: "CY", kibris: "CY", cy: "CY",
  malta: "MT",
  "united arab emirates": "AE", uae: "AE", bae: "AE", "birlesik arap emirlikleri": "AE", ae: "AE",
  "saudi arabia": "SA", "suudi arabistan": "SA",
  qatar: "QA", katar: "QA", qa: "QA",
  israel: "IL", israil: "IL",
  canada: "CA", kanada: "CA",
  australia: "AU", avustralya: "AU", au: "AU",
  singapore: "SG", sg: "SG",
  japan: "JP", japonya: "JP", jp: "JP",
  india: "IN", hindistan: "IN",
  azerbaijan: "AZ", azerbaycan: "AZ",
  russia: "RU", rusya: "RU", ru: "RU",
};

/** US state codes; several are also ISO country codes ("CA", "DE", "IN"). */
const US_STATES = new Set([
  "al", "ak", "az", "ar", "ca", "co", "ct", "de", "fl", "ga", "hi", "id", "il", "in", "ia", "ks", "ky", "la", "me", "md",
  "ma", "mi", "mn", "ms", "mo", "mt", "ne", "nv", "nh", "nj", "nm", "ny", "nc", "nd", "oh", "ok", "or", "pa", "ri", "sc",
  "sd", "tn", "tx", "ut", "vt", "va", "wa", "wv", "wi", "wy", "dc",
]);

/** Codes that are a US state when a city precedes them, else a country. */
const STATE_OR_COUNTRY: Record<string, string> = { ca: "CA", de: "DE", in: "IN", il: "IL", az: "AZ", mt: "MT", no: "NO", ar: "AR", co: "CO", id: "ID", ma: "MA", md: "MD", me: "ME", mn: "MN", pa: "PA", sc: "SC", va: "VA", ga: "GA", al: "AL", ne: "NE", sd: "SD", ms: "MS", mo: "MO", la: "LA" };

const WORK_TYPES: Record<string, RemoteType> = {
  remote: "remote",
  "fully remote": "remote",
  "remote first": "remote",
  "100 remote": "remote",
  uzaktan: "remote",
  "uzaktan calisma": "remote",
  anywhere: "remote",
  "work from home": "remote",
  wfh: "remote",
  hybrid: "hybrid",
  hibrit: "hybrid",
  onsite: "onsite",
  "on site": "onsite",
  "in office": "onsite",
  office: "onsite",
  ofis: "onsite",
  ofisten: "onsite",
  "ofisten calisma": "onsite",
};

const CITY_INDEX = new Map<string, { city: string; country: string }>();
for (const [city, country, ...aliases] of CITIES) {
  for (const key of [city, ...aliases]) CITY_INDEX.set(key, { city, country });
}

/** "Türkiye" → "TR", "Germany" → "DE", "XYZ" → null. Two-letter codes only when unambiguous. */
export function countryFromName(name: string): string | null {
  return COUNTRY_NAMES[matchKey(name)] ?? null;
}

/** Canonical city key: "İstanbul" → "istanbul", "München" → "munich"; unknown names folded. */
export function canonicalCity(name: string): string {
  const key = matchKey(name);
  return CITY_INDEX.get(key)?.city ?? key;
}

export interface ParsedLocation {
  /** Canonical city ("istanbul") or the folded first place name when the city is not in the table. */
  city: string | null;
  /** ISO-2 country, null when it cannot be told. */
  country: string | null;
  /** Work type written in the location ("(Hybrid)", "Remote"), else null. */
  workType: RemoteType | null;
  /** Value for jobs.location_norm: "istanbul, tr", "remote, us", "remote". */
  norm: string;
}

/** "Istanbul, Türkiye / Berlin" → its places in matchKey form. */
function placeParts(text: string): string[] {
  return text
    .split(/[,;/|·]| [-–—] /)
    .map((p) => matchKey(p))
    .filter((p) => p !== "");
}

/**
 * Every country a location may mean, ISO-2; [] when it names none. More than one for a job in two
 * countries ("Istanbul / Berlin") and for a code that is both a US state and a country ("Remote, DE").
 * For answers where a wrong country is worse than no answer; parseLocation picks one.
 */
export function locationCountries(raw: string | null | undefined): string[] {
  const named = new Set<string>();
  let codes: string[] = [];
  for (const part of placeParts((raw ?? "").replace(/[()[\]]/g, ","))) {
    const country = COUNTRY_NAMES[part] ?? CITY_INDEX.get(part)?.country;
    if (country) named.add(country);
    else if (US_STATES.has(part) || part in STATE_OR_COUNTRY) codes = [US_STATES.has(part) ? "US" : "", STATE_OR_COUNTRY[part] ?? ""].filter((c) => c !== "");
  }
  // "Berlin, DE" and "San Francisco, CA": the city says which of the two the code is.
  if (named.size > 0 && codes.some((c) => named.has(c))) codes = [];
  return [...new Set([...named, ...codes])];
}

/** Parses a free-text location. Empty or missing text → null. */
export function parseLocation(raw: string | null | undefined): ParsedLocation | null {
  if (raw == null || raw.trim() === "") return null;
  const seen: RemoteType[] = [];
  const noteWorkType = (key: string) => {
    const wt = WORK_TYPES[key];
    if (wt) seen.push(wt);
    return wt !== undefined;
  };

  const withoutParens = raw.replace(/[([]([^)\]]*)[)\]]/g, (_whole, inner: string) => {
    noteWorkType(matchKey(inner));
    return " ";
  });
  const parts = placeParts(withoutParens);

  let explicitCountry: string | null = null;
  let cityHit: { city: string; country: string } | null = null;
  let stateCountry: string | null = null;
  let firstPlace: string | null = null;

  for (const [i, part] of parts.entries()) {
    if (noteWorkType(part)) continue;
    const named = COUNTRY_NAMES[part];
    if (named) {
      explicitCountry ??= named;
      continue;
    }
    const city = CITY_INDEX.get(part);
    if (city) {
      cityHit ??= city;
      continue;
    }
    if (part.length === 2 && (US_STATES.has(part) || part in STATE_OR_COUNTRY)) {
      // "San Francisco, CA" → a state after a place name; "CA" alone → the country.
      stateCountry ??= i > 0 && US_STATES.has(part) ? "US" : (STATE_OR_COUNTRY[part] ?? null);
      continue;
    }
    firstPlace ??= part;
  }

  const city = cityHit?.city ?? firstPlace;
  const country = explicitCountry ?? cityHit?.country ?? stateCountry;
  const workType = seen[0] ?? null;
  const head = city ?? (workType === "remote" ? "remote" : null);
  const norm = [head, country?.toLowerCase()].filter((p): p is string => !!p).join(", ") || matchKey(withoutParens);
  return { city, country, workType, norm };
}

/** Work type: the agent's remote_type, else what the location text says. */
export function effectiveWorkType(job: Pick<ExtractedJob, "remote_type" | "location">): RemoteType | null {
  return job.remote_type ?? parseLocation(job.location)?.workType ?? null;
}

/**
 * RULES §3.3.
 * - remote: profile must accept remote; remote_allowed_regions null → unknown; [] or GLOBAL →
 *   pass; otherwise at least one work_authorization country must be inside a listed region.
 * - onsite/hybrid in an onsite_countries country: pass when onsite_cities is empty or lists the
 *   city (the list applies to every onsite country).
 * - onsite/hybrid elsewhere: pass only with relocation.
 */
export function locationFilter(job: ExtractedJob, profile: Profile): FilterResult {
  const workType = effectiveWorkType(job);
  if (workType === null) return unknown("location", "WORK_TYPE_UNKNOWN");

  if (workType === "remote") {
    if (profile.location.remote === "none") return fail("location", "REMOTE_NOT_ACCEPTED");
    const regions = job.remote_allowed_regions;
    if (regions === null) return unknown("location", "REMOTE_REGION_UNKNOWN");
    const access = regionsAccess(regions, profile.work_authorization, countryFromName);
    const detail = regions.join(", ") || undefined;
    if (access === "yes") return pass("location", "REMOTE_OK", detail);
    if (access === "unknown") return unknown("location", "REMOTE_REGION_UNKNOWN", detail);
    return fail("location", "REMOTE_REGION_NO_AUTH", detail);
  }

  const loc = parseLocation(job.location);
  if (loc === null || (loc.city === null && loc.country === null)) return unknown("location", "LOCATION_UNKNOWN");
  const allowedCities = profile.location.onsite_cities.map(canonicalCity).filter((c) => c !== "");
  const cityListed = loc.city !== null && allowedCities.includes(loc.city);

  if (loc.country === null) {
    return cityListed ? pass("location", "ONSITE_OK", loc.norm) : unknown("location", "LOCATION_UNKNOWN", loc.norm);
  }
  if (profile.location.onsite_countries.includes(loc.country)) {
    if (allowedCities.length === 0 || cityListed) return pass("location", "ONSITE_OK", loc.norm);
    if (loc.city === null) return unknown("location", "LOCATION_UNKNOWN", loc.norm);
    return fail("location", "ONSITE_CITY_NOT_ALLOWED", loc.norm);
  }
  return profile.location.relocation
    ? pass("location", "ONSITE_RELOCATION", loc.norm)
    : fail("location", "ONSITE_ABROAD", loc.norm);
}
