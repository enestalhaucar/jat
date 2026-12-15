import type { Command } from "commander";
import { checkSite } from "@/cli/commands/job";
import { profileAction } from "@/cli/commands/profile";
import { printJson } from "@/cli/output";
import { checkLimits, type LimitsResult } from "@/core/limits";
import type { Profile } from "@/core/profile/schema";
import { normalizeCompany } from "@/core/rules/normalize";
import { getDb } from "@/io/db/client";
import type { Db } from "@/io/db/repo";
import { limitsInputFor } from "@/io/limits";
import { loadProfileOrThrow } from "@/io/profile/load";

/** `jat limits check` (RULES §9): may the agent apply at this site now, and how long must it wait? */
export function limitsFor(
  db: Db,
  profile: string,
  input: { site: string; company?: string | null; limits: Profile["limits"]; now?: Date; random?: () => number },
): LimitsResult {
  // Without a company nothing matches the empty key, so the company limit cannot deny.
  const companyNorm = input.company ? normalizeCompany(input.company) : "";
  return checkLimits(
    limitsInputFor(db, profile, checkSite(input.site), companyNorm, input.now ?? new Date(), {
      limits: input.limits,
      random: input.random,
    }),
  );
}

export function register(program: Command): void {
  const limits = program.command("limits").description("Daily limits, closed sites and pacing (RULES §9).");

  limits
    .command("check")
    .description(
      "→ {allowed:true, wait_seconds, delay_seconds} or {allowed:false, code, reset_at}. Both exit 0: a denial is an answer. " +
        "DAILY_TOTAL_REACHED also carries site_closed when the site itself is closed today.",
    )
    .argument("<profile>", "profile name")
    .requiredOption("--site <site>", "site where the form is submitted (the --site of app applying)")
    .option("--company <company>", "company name, for the per-company limit")
    .action((profile: string, opts: { site: string; company?: string }) =>
      profileAction(() => {
        const data = loadProfileOrThrow(profile);
        printJson(limitsFor(getDb(), profile, { site: opts.site, company: opts.company ?? null, limits: data.profile.limits }));
      }),
    );
}
