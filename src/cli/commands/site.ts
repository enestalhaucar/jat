import { type Command, Option } from "commander";
import { CliError, printJson } from "@/cli/output";
import { checkSite, parseId } from "@/cli/commands/job";
import { profileAction } from "@/cli/commands/profile";
import { AGENT_SITE_EVENT_TYPES, type AgentSiteEventType } from "@/core/status-values";
import { getDb } from "@/io/db/client";
import { type Db, getRun, insertSiteEvent } from "@/io/db/repo";
import { existingProfileDir } from "@/io/profile/names";

/**
 * `jat site event` (plan P9a, RULES §9): the agent records what a site did. One captcha or block
 * closes the site for the local day; three errors in a row (no ok in between) close it too. The
 * closure itself is decided by core/limits.ts checkLimits (read via src/io/limits.ts). Opening a
 * closed site again is the owner's decision (dashboard), so `reopened` is not a type here.
 */

export const MAX_DETAIL_LENGTH = 2000;

export interface SiteEventInput {
  site: string;
  type: AgentSiteEventType;
  detail?: string | null;
  runId?: number | null;
  now?: Date;
}

export function recordSiteEvent(db: Db, profile: string, input: SiteEventInput) {
  const site = checkSite(input.site);
  if (!AGENT_SITE_EVENT_TYPES.includes(input.type)) {
    throw new CliError("INVALID_VALUE", `--type must be one of ${AGENT_SITE_EVENT_TYPES.join(", ")}`);
  }
  const detail = input.detail?.trim() ? input.detail.trim().slice(0, MAX_DETAIL_LENGTH) : null;
  if (input.runId != null && !getRun(db, profile, input.runId)) {
    throw new CliError("RUN_NOT_FOUND", `run ${input.runId} not found for profile ${profile}`);
  }
  const ev = insertSiteEvent(db, { profile, site, type: input.type, detail, runId: input.runId ?? null, now: input.now });
  return { ok: true, id: ev.id, site: ev.site, type: ev.type, detail: ev.detail, run_id: ev.runId, created_at: ev.createdAt };
}

interface EventOptions {
  site: string;
  type: AgentSiteEventType;
  detail?: string;
  run?: string;
}

export function register(program: Command): void {
  const site = program.command("site").description("Site health events (RULES §9).");

  site
    .command("event")
    .description("Record a site event. captcha/block closes the site for today; 3 errors in a row too; ok resets the error streak.")
    .argument("<profile>", "profile name")
    .requiredOption("--site <site>", "site key, the same one used in `job add --site`")
    .addOption(new Option("--type <type>", "event type").choices(AGENT_SITE_EVENT_TYPES).makeOptionMandatory())
    .option("--detail <text>", "short description (stored, max 2000 chars)")
    .option("--run <id>", "run id from `run start`")
    .action((profile: string, opts: EventOptions) =>
      profileAction(() => {
        existingProfileDir(profile);
        const runId = opts.run === undefined ? null : parseId(opts.run, "--run");
        printJson(recordSiteEvent(getDb(), profile, { site: opts.site, type: opts.type, detail: opts.detail ?? null, runId }));
      }),
    );
}
