import { type Profile, SITE_KEYS } from "@/core/profile/schema";

/**
 * The closed list of site keys. Daily limits, pacing and site closures are counted per key, so one
 * site must have exactly one: "kariyer-net" next to "kariyer_net" would get its own limit and stay
 * open after a CAPTCHA. Every command that takes a site goes through siteKey().
 */

export const ATS_SITE_KEYS = ["greenhouse", "lever", "workday", "ashby", "smartrecruiters"] as const;

/** Profile switches, then the ATS sites that share the switch `company_ats`. */
export const ALL_SITE_KEYS = [...SITE_KEYS, ...ATS_SITE_KEYS] as const;
export type SiteKey = (typeof ALL_SITE_KEYS)[number];

/** Names people write for a key, with every separator as "_". */
const ALIASES: Record<string, SiteKey> = {
  kariyer: "kariyer_net",
  kariyernet: "kariyer_net",
  company: "company_ats",
  company_site: "company_ats",
  ats: "company_ats",
  glassdoor_easy_apply: "indeed",
  indeed_smartapply: "indeed",
  smartapply: "indeed",
  myworkday: "workday",
  myworkdayjobs: "workday",
  ashbyhq: "ashby",
  smart_recruiters: "smartrecruiters",
};

/** Registrable domains; smartapply.indeed.com (also Glassdoor's "Easy Apply") is an Indeed form. */
const DOMAINS: Record<string, SiteKey> = {
  "linkedin.com": "linkedin",
  "indeed.com": "indeed",
  "glassdoor.com": "glassdoor",
  "kariyer.net": "kariyer_net",
  "greenhouse.io": "greenhouse",
  "lever.co": "lever",
  "workday.com": "workday",
  "myworkdayjobs.com": "workday",
  "myworkdaysite.com": "workday",
  "ashbyhq.com": "ashby",
  "smartrecruiters.com": "smartrecruiters",
};

function isSiteKey(value: string): value is SiteKey {
  return (ALL_SITE_KEYS as readonly string[]).includes(value);
}

/** "kariyer-net", "www.kariyer.net", "Kariyer_Net" → "kariyer_net"; null for an unknown site. */
export function siteKey(raw: string): SiteKey | null {
  const value = raw.trim().toLowerCase();
  const domain = Object.keys(DOMAINS).find((d) => value === d || value.endsWith(`.${d}`));
  if (domain) return DOMAINS[domain]!;
  const folded = value.replace(/[\s.-]+/g, "_");
  return isSiteKey(folded) ? folded : (Object.hasOwn(ALIASES, folded) ? ALIASES[folded]! : null);
}

/**
 * The site whose form is filled for a posting found at `site`: Glassdoor's "Easy Apply" opens
 * Indeed's form, so it uses up Indeed's limit and pause.
 */
export function formSite(site: SiteKey): SiteKey {
  return site === "glassdoor" ? "indeed" : site;
}

export type SearchOnlyReason = "EASY_APPLY_OFF" | "CV_NOT_AS_IS";

/**
 * Why a site is only for finding jobs; null when applications may be sent there. RULES §4: LinkedIn's
 * own form is used only after the owner switched it on, and never for a tailored CV, because it
 * takes no file.
 */
export function searchOnlyReason(site: string, settings: Pick<Profile, "cv" | "linkedin_easy_apply">): SearchOnlyReason | null {
  if (site !== "linkedin") return null;
  if (!settings.linkedin_easy_apply.enabled) return "EASY_APPLY_OFF";
  return settings.cv.mode === "as_is" ? null : "CV_NOT_AS_IS";
}

/** [min, max] minutes between two applications at a site (RULES §9); LinkedIn has its own, longer range (§4). */
export function siteDelayMinutes(settings: Pick<Profile, "limits" | "linkedin_easy_apply">, site: string): [number, number] {
  return site === "linkedin" ? settings.linkedin_easy_apply.delay_minutes : settings.limits.same_site_delay_minutes;
}

/** The owner's switch for the site (profile.yaml > sites); ATS sites share `company_ats`. */
export function isSiteEnabled(sites: Profile["sites"], site: SiteKey): boolean {
  return sites[(SITE_KEYS as readonly string[]).includes(site) ? (site as keyof Profile["sites"]) : "company_ats"];
}

/** Daily limit of a site key. A key the owner spelled differently in profile.yaml still counts. */
export function siteDailyLimit(limits: Profile["limits"], site: string): number {
  const perSite = limits.per_site_per_day;
  const own = Object.entries(perSite).filter(([key]) => key !== "default" && (key === site || siteKey(key) === site));
  return own.length > 0 ? Math.min(...own.map(([, n]) => n)) : perSite.default;
}
