import type { Command } from "commander";
import { profileAction } from "@/cli/commands/profile";
import { appSummary, byScore } from "@/cli/lifecycle";
import { printJson } from "@/cli/output";
import { getDb } from "@/io/db/client";
import { applicationsByStatus, type Db, latestEvaluation } from "@/io/db/repo";
import { existingProfileDir } from "@/io/profile/names";

/**
 * `jat queue list`: read only. There is no approve command and there must never be one: the agent
 * cannot approve its own queue, only the owner can, on the dashboard (RULES §8, plan §1.3).
 */
export function queueList(db: Db, profile: string, opts: { approved?: boolean } = {}) {
  const items = applicationsByStatus(db, profile, ["queued"], opts.approved ? { approved: true } : {})
    .map((app) => {
      const evaluation = latestEvaluation(db, profile, app.jobId);
      return {
        ...appSummary(db, app),
        codes: evaluation?.reasonCodes ?? [],
        score_reasons: evaluation?.scoreReasons ?? null,
        approved: app.queueApprovedBy === "user",
        approved_at: app.queueApprovedAt,
      };
    })
    .sort(byScore);
  return { count: items.length, items };
}

export function register(program: Command): void {
  const queue = program.command("queue").description("Queued postings (read only; the owner approves them on the dashboard).");

  queue
    .command("list")
    .description("Queued postings, best score first → {count, items}.")
    .argument("<profile>", "profile name")
    .option("--approved", "only the ones the owner approved")
    .action((profile: string, opts: { approved?: boolean }) =>
      profileAction(() => {
        existingProfileDir(profile);
        printJson(queueList(getDb(), profile, opts));
      }),
    );
}
