import type { Command } from "commander";
import { RUN_STALE_AFTER_MS } from "@/cli/commands/run";
import { CliError, printJson } from "@/cli/output";
import { getDb } from "@/io/db/client";
import { type Db, profilesRunningSince } from "@/io/db/repo";
import { applyUpdate, type ApplyOptions, type UpdateResult } from "@/io/update/apply";
import { checkForUpdate } from "@/io/update/check";

export function runUpdate(db: Db, opts: ApplyOptions = {}, now: Date = new Date()): Extract<UpdateResult, { ok: true }> {
  const running = profilesRunningSince(db, new Date(now.getTime() - RUN_STALE_AFTER_MS));
  if (running.length > 0) {
    throw new CliError("RUN_OPEN", `Açık bir çalıştırma var (${running.join(", ")}). Bitince güncelle.`, { profiles: running });
  }
  const result = applyUpdate(opts);
  if (!result.ok) throw new CliError(result.code, result.error, result.files ? { files: result.files } : undefined);
  return result;
}

export function register(program: Command): void {
  const update = program.command("update").description("Newer versions of JAT itself: tell about them, and install one when the owner asks.");
  update
    .command("check")
    .description("Is there a newer version, and what is new in it. Asks GitHub at most every 6 hours.")
    .option("--force", "ask now")
    .action(async (opts: { force?: boolean }) => printJson(await checkForUpdate({ force: opts.force })));
  update
    .command("apply")
    .description("Move this copy to the official main branch and install the packages. Refuses instead of overwriting anything.")
    .action(() => printJson({ ...runUpdate(getDb()), restart_dashboard: true }));
}
