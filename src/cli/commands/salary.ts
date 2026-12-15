import { type Command, Option } from "commander";
import { profileAction } from "@/cli/commands/profile";
import { CliError, printJson } from "@/cli/output";
import type { Profile } from "@/core/profile/schema";
import { chooseSalary, type SalaryBasis, type SalaryPeriod, type SalaryRequest } from "@/core/salary";
import { loadProfileOrThrow } from "@/io/profile/load";

/** `jat salary` (RULES §7): the figure to type into the form. */
export function salaryFor(profile: Pick<Profile, "salary">, request: SalaryRequest) {
  const choice = chooseSalary(profile, request);
  if (!choice.ok) {
    throw new CliError(
      choice.code,
      `no salary for currency ${JSON.stringify(request.currency)}: only TRY, USD and EUR (record it: blocked add --reason SALARY_CURRENCY)`,
      { currency: request.currency },
    );
  }
  return choice;
}

export function register(program: Command): void {
  program
    .command("salary")
    .description(
      "Salary expectation for a form (RULES §7) → {ok, currency, basis, period, amount[, min, max]}. " +
        "Leave out what the form does not say; another currency exits 2 with SALARY_CURRENCY_UNSUPPORTED.",
    )
    .argument("<profile>", "profile name")
    .option("--currency <code>", "currency the posting or form states (TRY, USD, EUR, …)")
    .option("--country <code>", "country of the job (TR, US, DE, EU, …); decides when no currency is stated")
    .addOption(new Option("--basis <basis>", "only if the form asks for one").choices(["net", "gross"]))
    .addOption(new Option("--period <period>", "only if the form asks for one").choices(["monthly", "yearly"]))
    .option("--range", "the form wants a range: adds min and max")
    .action(
      (
        profile: string,
        opts: { currency?: string; country?: string; basis?: SalaryBasis; period?: SalaryPeriod; range?: boolean },
      ) =>
        profileAction(() => {
          const data = loadProfileOrThrow(profile);
          printJson(
            salaryFor(data.profile, {
              currency: opts.currency ?? null,
              country: opts.country ?? null,
              basis: opts.basis ?? null,
              period: opts.period ?? null,
              range: opts.range ?? false,
            }),
          );
        }),
    );
}
