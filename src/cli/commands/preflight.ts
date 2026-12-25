import type { Command } from "commander";
import { CliError, printJson } from "@/cli/output";
import { profileAction } from "@/cli/commands/profile";
import { FIELDS_CHECK, registerPreflightCheck } from "@/core/profile/preflight";
import { PREFLIGHT_CHECKS, runPreflight } from "@/io/preflight";
import { checkForUpdate } from "@/io/update/check";

export { runPreflight };
/** Reads and YAML-parses the three files without schema validation (preflight judges them). */
export { readRawFiles as readRawProfileFiles } from "@/io/profile/settings-form";

/*
 * Extension point: every check in PREFLIGHT_CHECKS (src/io/preflight.ts) is registered once at
 * module load and runs unless `--skip <name>` names it.
 */
for (const [name, check] of PREFLIGHT_CHECKS) registerPreflightCheck(name, check);

export function parseSkip(raw: string | undefined): string[] {
  const names = (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s !== "");
  if (names.includes(FIELDS_CHECK)) {
    throw new CliError("INVALID_SKIP", `the "${FIELDS_CHECK}" check cannot be skipped`);
  }
  return [...new Set(names)];
}

export function register(program: Command): void {
  program
    .command("preflight")
    .description(
      "RULES §2.1 preflight: required fields, template values, salaries, sites, thresholds + registered checks " +
        "(cv, mail). Lists every problem; exit 0 when ok, 2 otherwise. The result is cached in kv for the dashboard.",
    )
    .argument("<profile>", "profile name")
    .option("--skip <checks>", "comma-separated registered checks to skip, e.g. cv,mail")
    .action((name: string, opts: { skip?: string }) =>
      profileAction(async () => {
        const [report, update] = await Promise.all([runPreflight(name, { skip: parseSkip(opts.skip) }), checkForUpdate()]);
        // Only a notice for the owner: it never changes the verdict.
        const answer = update.available ? { ...report, update: { current: update.current, latest: update.latest, releases: update.releases } } : report;
        if (report.ok) {
          printJson(answer);
          return;
        }
        printJson({ ...answer, error: `preflight failed: ${report.problems.length} problem(s)`, code: "PREFLIGHT_FAILED" });
        process.exitCode = 2;
      }),
    );
}
