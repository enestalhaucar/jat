import { type Command, Option } from "commander";
import { CliError, printJson } from "@/cli/output";
import { createProfile } from "@/io/profile/create";
import { ProfileError } from "@/io/profile/errors";
import { parseCliValue, parsePath, setAtPath } from "@/io/profile/edit";
import { loadProfileOrThrow } from "@/io/profile/load";
import { updateProfileFile } from "@/io/profile/save";

/** ProfileError → CliError ({error, code} + exit 2). Shared by the answers and blacklist commands. */
export async function profileAction<T>(fn: () => Promise<T> | T): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ProfileError) throw new CliError(err.code, err.message, err.details);
    throw err;
  }
}

export function showProfile(name: string) {
  const data = loadProfileOrThrow(name);
  return { name, ...data };
}

export type SettableFile = "profile" | "answers";

/**
 * --value is parsed as JSON first (50000, true, ["tr","en"]). If that value fails validation and the
 * raw text differs from it (e.g. a phone number 5551234567 where a string is expected), the raw
 * text is tried as a string before reporting the first error.
 */
export async function setProfileValue(name: string, file: SettableFile, rawPath: string, rawValue: string) {
  const segments = parsePath(rawPath);
  const parsed = parseCliValue(rawValue);
  const write = (value: unknown) => updateProfileFile(name, file, (doc) => setAtPath(doc, segments, value));
  try {
    const { changed } = await write(parsed);
    return { ok: true, name, file, path: rawPath, value: parsed, changed };
  } catch (err) {
    if (!(err instanceof ProfileError && err.code === "VALIDATION_FAILED") || typeof parsed === "string") throw err;
    try {
      const { changed } = await write(rawValue);
      return { ok: true, name, file, path: rawPath, value: rawValue, changed };
    } catch {
      throw err;
    }
  }
}

export function register(program: Command): void {
  const profile = program.command("profile").description("Read and change profiles/<name> (profile.yaml, answers.yaml, blacklist.yaml).");

  profile
    .command("create")
    .description(
      "Create profiles/<name>/ from the template: empty personal fields, no CV, no .env. Never overwrites: " +
        "exit 2 with PROFILE_EXISTS when the folder is there. → {ok, name, dir}.",
    )
    .argument("<name>", "new profile name: lower-case letters, digits and -")
    .action((name: string) =>
      profileAction(async () => {
        printJson({ ok: true, ...(await createProfile(name)) });
      }),
    );

  profile
    .command("show")
    .description("Print the parsed profile, answers and blacklist as JSON. Never reads .env.")
    .argument("<name>", "profile name")
    .action((name: string) =>
      profileAction(() => {
        printJson(showProfile(name));
      }),
    );

  profile
    .command("set")
    .description(
      "Set one value (validated, comment-preserving). --value is JSON when it parses, else a string; " +
        "a JSON value of the wrong type is retried as the raw string.",
    )
    .argument("<name>", "profile name")
    .requiredOption("--path <path>", "dotted path, e.g. salary.USD.net")
    .requiredOption("--value <value>", 'new value, e.g. 50000, true, \'["tr","en"]\', "Acme"')
    .addOption(new Option("--file <file>", "file to edit").choices(["profile", "answers"]).default("profile"))
    .action((name: string, opts: { path: string; value: string; file: SettableFile }) =>
      profileAction(async () => {
        printJson(await setProfileValue(name, opts.file, opts.path, opts.value));
      }),
    );
}
