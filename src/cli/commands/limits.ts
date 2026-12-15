import type { Command } from "commander";
import { checkSite } from "@/cli/commands/job";
import { profileAction } from "@/cli/commands/profile";
import { printJson } from "@/cli/output";
import { checkLimits, type LimitsResult } from "@/core/limits";
import type { Profile } from "@/core/profile/schema";
import { normalizeCompany } from "@/core/rules/normalize";
import { type EasyApplyRefusal, easyApplyRefusal } from "@/io/cv/linkedin";
import { getDb } from "@/io/db/client";
import type { Db } from "@/io/db/repo";
import { limitsInputFor } from "@/io/limits";
import { loadProfileOrThrow } from "@/io/profile/load";
import { todayTotal } from "@/io/runs";

/** RULES §4: LinkedIn takes no application with these settings or this CV. No time when that ends: the owner changes it. */
export type LinkedinDenial = { allowed: false } & EasyApplyRefusal;

/**
 * `jat limits check` (RULES §9): may the agent apply at this site now, and how long must it wait?
 * LinkedIn also needs the owner's switch and their confirmed CV (RULES §4); when it is closed today
 * that is said instead, because then it may not be searched either.
 */
export function limitsFor(
  db: Db,
  profile: string,
  input: { site: string; company?: string | null; settings: Profile; now?: Date; random?: () => number },
): LimitsResult | LinkedinDenial {
  const site = checkSite(input.site);
  // Without a company nothing matches the empty key, so the company limit cannot deny.
  const companyNorm = input.company ? normalizeCompany(input.company) : "";
  const result = checkLimits(
    limitsInputFor(db, profile, site, companyNorm, input.now ?? new Date(), { settings: input.settings, random: input.random }),
  );
  if (site !== "linkedin") return result;
  const closed = !result.allowed && (result.code === "SITE_CLOSED_CAPTCHA" || result.code === "SITE_CLOSED_ERRORS");
  const refusal = closed ? null : easyApplyRefusal(db, profile, input.settings);
  return refusal ? { allowed: false, ...refusal } : result;
}

export function register(program: Command): void {
  const limits = program.command("limits").description("Daily limits, closed sites and pacing (RULES §9).");

  limits
    .command("check")
    .description(
      "→ {allowed:true, wait_seconds, delay_seconds} or {allowed:false, code, reset_at}, with today_total. Both exit 0: a denial is an answer. " +
        "DAILY_TOTAL_REACHED also carries site_closed when the site itself is closed today; SITE_SEARCH_ONLY and LINKEDIN_CV_UNCONFIRMED (linkedin) " +
        "carry a reason instead of reset_at.",
    )
    .argument("<profile>", "profile name")
    .requiredOption("--site <site>", "site where the form is submitted (the --site of app applying)")
    .option("--company <company>", "company name, for the per-company limit")
    .action((profile: string, opts: { site: string; company?: string }) =>
      profileAction(() => {
        const { profile: settings } = loadProfileOrThrow(profile);
        const [db, now] = [getDb(), new Date()];
        const answer = limitsFor(db, profile, { site: opts.site, company: opts.company ?? null, settings, now });
        printJson({ ...answer, today_total: todayTotal(db, profile, now) });
      }),
    );
}
