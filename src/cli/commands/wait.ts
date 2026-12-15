import { setTimeout as sleep } from "node:timers/promises";
import type { Command } from "commander";
import { limitsFor } from "@/cli/commands/limits";
import { profileAction } from "@/cli/commands/profile";
import { CliError, printJson } from "@/cli/output";
import { getDb } from "@/io/db/client";
import { loadProfileOrThrow } from "@/io/profile/load";

/**
 * `jat wait` (RULES §9 pacing). Claude Code's Bash tool stops a command after at most 600 s, so
 * one call waits at most 540 s; a longer wait returns what is left.
 */
export const MAX_WAIT_SECONDS = 540;

export function parseSeconds(raw: string): number {
  const n = Number(raw);
  if (!/^\d+$/.test(raw.trim()) || n > MAX_WAIT_SECONDS) {
    throw new CliError("INVALID_VALUE", `--seconds must be an integer 0-${MAX_WAIT_SECONDS}, got ${JSON.stringify(raw)}`);
  }
  return n;
}

export async function waitSeconds(seconds: number, pause: (ms: number) => Promise<unknown> = sleep) {
  const now = Math.min(seconds, MAX_WAIT_SECONDS);
  if (now > 0) await pause(now * 1000);
  return seconds > now ? { waited_seconds: now, remaining_seconds: seconds - now } : { waited_seconds: now };
}

export function register(program: Command): void {
  program
    .command("wait")
    .description(
      `Wait N seconds, or the time the site still needs between two applications → {waited_seconds}. At most ${MAX_WAIT_SECONDS} s per call. ` +
        "Give the Bash tool a timeout of at least N*1000+30000 ms (600000 with --site), or it kills the wait.",
    )
    .argument("[profile]", "profile name, with --site")
    .option("--seconds <n>", `seconds to wait, at most ${MAX_WAIT_SECONDS}`)
    .option("--site <site>", "wait until the next application at this site is allowed")
    .action((profile: string | undefined, opts: { seconds?: string; site?: string }) =>
      profileAction(async () => {
        if (opts.seconds !== undefined && opts.site === undefined && profile === undefined) {
          printJson(await waitSeconds(parseSeconds(opts.seconds)));
          return;
        }
        if (profile === undefined || opts.site === undefined || opts.seconds !== undefined) {
          throw new CliError("USAGE", "use either: wait --seconds <n>, or: wait <profile> --site <site>");
        }
        const { profile: settings } = loadProfileOrThrow(profile);
        const r = limitsFor(getDb(), profile, { site: opts.site, settings });
        // A closed site or a used-up quota does not open by waiting a few minutes.
        printJson(r.allowed ? await waitSeconds(r.wait_seconds) : { waited_seconds: 0, ...r });
      }),
    );
}
