import type { ExtractedJob } from "@/core/job/extracted";
import type { Profile } from "@/core/profile/schema";
import { matchKey } from "@/core/text";
import { fail, type FilterResult, pass, unknown } from "./codes";

/**
 * Role and tech-stack filters (RULES §3.1).
 *
 * Role names are compared as whole-word phrases after folding and a small synonym step, so
 * "Backend Geliştirici", "Back-End Engineer" and "Backend Developer" are the same role and
 * "Yazılım Mühendisi" = "Software Engineer". Order: excluded (never accepted) → primary →
 * secondary → otherwise unknown (queued for review; RULES §1.2).
 */

/** Words that all mean "the person who builds it". */
const ROLE_NOUNS = new Set([
  "developer",
  "engineer",
  "dev",
  "programmer",
  "gelistirici",
  "gelistiricisi",
  "muhendis",
  "muhendisi",
  "programci",
  "programcisi",
]);
const ROLE_WORDS: Record<string, string> = { yazilim: "software" };
const ROLE_PHRASES: [RegExp, string][] = [
  [/\bback end\b/g, "backend"],
  [/\bfront end\b/g, "frontend"],
  [/\bfull stack\b/g, "fullstack"],
];

/** "Back-End Geliştirici" → "backend dev". */
export function roleKey(s: string): string {
  let key = matchKey(s);
  for (const [re, to] of ROLE_PHRASES) key = key.replace(re, to);
  return key
    .split(" ")
    .filter((t) => t !== "")
    .map((t) => (ROLE_NOUNS.has(t) ? "dev" : (ROLE_WORDS[t] ?? t)))
    .join(" ");
}

function phraseIn(text: string, phrase: string): boolean {
  return phrase !== "" && ` ${text} `.includes(` ${phrase} `);
}

/** Matches a profile role against the title, or against role_family by its core ("backend dev" ↔ "backend"). */
function roleMatches(role: string, titleKey: string | null, familyKey: string | null): boolean {
  const r = roleKey(role);
  if (r === "") return false;
  if (titleKey !== null && phraseIn(titleKey, r)) return true;
  if (familyKey === null) return false;
  const core = r.replace(/(^| )dev$/, "").trim();
  return familyKey === r || (core !== "" && familyKey === core);
}

/** Seniority and generic area words skipped when reading the tech word of "<tech> Developer". */
const TECH_TITLE_SKIP = new Set([
  "senior", "sr", "junior", "jr", "mid", "lead", "staff", "principal", "kidemli", "kd",
  "backend", "frontend", "fullstack", "software",
]);

/**
 * The tech part of a "<tech> Developer/Engineer/Geliştirici/Mühendis" title, in roleKey form:
 * "Senior Java Developer" → "java", "Node.js Backend Developer" → "node js". Null when the title
 * has no role noun or nothing but seniority/area words before it.
 */
export function titleTech(titleKey: string): string | null {
  const tokens = titleKey.split(" ");
  const nounAt = tokens.indexOf("dev");
  if (nounAt <= 0) return null;
  const tech = tokens.slice(0, nounAt).filter((t) => !TECH_TITLE_SKIP.has(t));
  return tech.length > 0 ? tech.join(" ") : null;
}

/** The profile technology the title's tech word names, if any. */
function titleTechIn(tech: string | null, list: readonly string[]): string | undefined {
  if (tech === null) return undefined;
  const key = techKey(tech);
  return list.find((t) => techMatches(key, techKey(t)));
}

export function roleFilter(job: Pick<ExtractedJob, "title" | "role_family">, profile: Profile): FilterResult {
  const titleKey = job.title?.trim() ? roleKey(job.title) : null;
  const familyKey = job.role_family?.trim() ? roleKey(job.role_family) : null;
  if (titleKey === null && familyKey === null) return unknown("role", "ROLE_UNKNOWN");

  const excludedByTitle = (role: string) => {
    const r = roleKey(role);
    return (titleKey !== null && phraseIn(titleKey, r)) || (familyKey !== null && phraseIn(familyKey, r));
  };
  const excluded = profile.roles.excluded.find(excludedByTitle);
  if (excluded !== undefined) return fail("role", "ROLE_EXCLUDED", excluded);

  const primary = profile.roles.primary.find((r) => roleMatches(r, titleKey, familyKey));
  if (primary !== undefined) return pass("role", "ROLE_PRIMARY", primary);
  // "<tech> Developer": a tech.core word counts as the primary family, a tech.familiar word as secondary.
  const tech = titleKey === null ? null : titleTech(titleKey);
  const core = titleTechIn(tech, profile.tech.core);
  if (core !== undefined) return pass("role", "ROLE_PRIMARY", `${core} (tech.core)`);
  const secondary = profile.roles.secondary.find((r) => roleMatches(r, titleKey, familyKey));
  if (secondary !== undefined) return pass("role", "ROLE_SECONDARY", secondary);
  const familiar = titleTechIn(tech, profile.tech.familiar);
  if (familiar !== undefined) return pass("role", "ROLE_SECONDARY", `${familiar} (tech.familiar)`);
  return unknown("role", "ROLE_UNMATCHED", job.title ?? job.role_family ?? undefined);
}

/** Spellings of the same technology, in matchKey form → canonical key. */
const TECH_ALIASES: Record<string, string> = {
  "node js": "nodejs",
  node: "nodejs",
  "react js": "react",
  reactjs: "react",
  "vue js": "vue",
  vuejs: "vue",
  "next js": "nextjs",
  "nest js": "nestjs",
  "angular js": "angularjs",
  postgres: "postgresql",
  psql: "postgresql",
  "postgre sql": "postgresql",
  k8s: "kubernetes",
  golang: "go",
  js: "javascript",
  ts: "typescript",
  net: "dotnet",
  "net core": "dotnet",
  "asp net": "dotnet",
  "asp net core": "dotnet",
  "amazon web services": "aws",
  "google cloud": "gcp",
  "google cloud platform": "gcp",
  springboot: "spring boot",
  mssql: "sql server",
  "ms sql": "sql server",
  "microsoft sql server": "sql server",
  mongo: "mongodb",
  "c sharp": "c#",
  csharp: "c#",
};

/** "Node.js" → "nodejs", "Spring Boot" → "spring boot", ".NET Core" → "dotnet". */
export function techKey(s: string): string {
  const key = matchKey(s);
  return TECH_ALIASES[key] ?? key;
}

/** Equal keys, or one key's words are a contiguous part of the other's ("spring" ↔ "spring boot"). */
function techMatches(a: string, b: string): boolean {
  if (a === "" || b === "") return false;
  return a === b || ` ${a} `.includes(` ${b} `) || ` ${b} `.includes(` ${a} `);
}

/** RULES §3.1: no overlap at all between the posting's stack and tech.core + tech.familiar → fail. */
export function techFilter(job: Pick<ExtractedJob, "tech_stack">, profile: Profile): FilterResult {
  if (job.tech_stack === null) return unknown("tech", "TECH_UNKNOWN");
  const mine = [...profile.tech.core, ...profile.tech.familiar].map(techKey);
  const shared = job.tech_stack.filter((t) => mine.some((m) => techMatches(techKey(t), m)));
  return shared.length > 0
    ? pass("tech", "TECH_OVERLAP", shared.join(", "))
    : fail("tech", "TECH_NO_OVERLAP", job.tech_stack.join(", ") || undefined);
}
