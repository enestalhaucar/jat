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
  const secondary = profile.roles.secondary.find((r) => roleMatches(r, titleKey, familyKey));
  if (secondary !== undefined) return pass("role", "ROLE_SECONDARY", secondary);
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
