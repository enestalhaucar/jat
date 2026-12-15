import type { Command } from "commander";
import { checkSite } from "@/cli/commands/job";
import { profileAction } from "@/cli/commands/profile";
import { printJson } from "@/cli/output";
import { checkLimits, type LimitsResult } from "@/core/limits";
import type { Profile } from "@/core/profile/schema";
import { normalizeCompany } from "@/core/rules/normalize";
import { isSearchOnly } from "@/core/sites";
import { getDb } from "@/io/db/client";
import type { Db } from "@/io/db/repo";
import { limitsInputFor } from "@/io/limits";
import { loadProfileOrThrow } from "@/io/profile/load";
import { todayTotal } from "@/io/runs";

/** RULES §4: no application is ever sent on this site, so there is no time when it opens. */
export interface SearchOnlyDenial {
  allowed: false;
  code: "SITE_SEARCH_ONLY";
}

/**
 * `jat limits check` (RULES §9): may the agent apply at this site now, and how long must it wait? A
 * search-only site is never allowed; when it is closed today that is said instead, because then it
 * may not be searched either.
 */
export function limitsFor(
  db: Db,
  profile: string,
  input: { site: string; company?: string | null; limits: Profile["limits"]; now?: Date; random?: () => number },
): LimitsResult | SearchOnlyDenial {
  const site = checkSite(input.site);
  // Without a company nothing matches the empty key, so the company limit cannot deny.
  const companyNorm = input.company ? normalizeCompany(input.company) : "";
  const result = checkLimits(
    limitsInputFor(db, profile, site, companyNorm, input.now ?? new Date(), { limits: input.limits, random: input.random }),
  );
  if (!isSearchOnly(site)) return result;
  const closed = !result.allowed && (result.code === "SITE_CLOSED_CAPTCHA" || result.code === "SITE_CLOSED_ERRORS");
  return closed ? result : { allowed: false, code: "SITE_SEARCH_ONLY" };
}

export function register(program: Command): void {
  const limits = program.command("limits").description("Daily limits, closed sites and pacing (RULES §9).");

  limits
    .command("check")
    .description(
      "→ {allowed:true, wait_seconds, delay_seconds} or {allowed:false, code, reset_at}, with today_total. Both exit 0: a denial is an answer. " +
        "DAILY_TOTAL_REACHED also carries site_closed when the site itself is closed today; SITE_SEARCH_ONLY (linkedin) has no reset_at.",
    )
    .argument("<profile>", "profile name")
    .requiredOption("--site <site>", "site where the form is submitted (the --site of app applying)")
    .option("--company <company>", "company name, for the per-company limit")
    .action((profile: string, opts: { site: string; company?: string }) =>
      profileAction(() => {
        const data = loadProfileOrThrow(profile);
        const [db, now] = [getDb(), new Date()];
        const answer = limitsFor(db, profile, { site: opts.site, company: opts.company ?? null, limits: data.profile.limits, now });
        printJson({ ...answer, today_total: todayTotal(db, profile, now) });
      }),
    );
}
