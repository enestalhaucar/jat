import { type Command, Option } from "commander";
import { printJson } from "@/cli/output";
import { profileAction } from "@/cli/commands/profile";
import { addJob, addToStringList, removeFromStringList, removeJob } from "@/io/profile/edit";
import { ProfileError } from "@/io/profile/errors";
import { updateProfileFile } from "@/io/profile/save";

export const BLACKLIST_TYPES = ["company", "job", "keyword"] as const;
export type BlacklistType = (typeof BLACKLIST_TYPES)[number];

/** Reason stored for a job entry added without --reason. */
export const DEFAULT_JOB_REASON = "manual";

const LIST_KEY = { company: "companies", keyword: "keywords" } as const;

function checkValue(type: BlacklistType, raw: string): string {
  const value = raw.trim();
  if (value === "") throw new ProfileError("INVALID_VALUE", "--value must not be empty");
  if (type === "job") {
    let url: URL | undefined;
    try {
      url = new URL(value);
    } catch {
      url = undefined;
    }
    if (!url || (url.protocol !== "http:" && url.protocol !== "https:")) {
      throw new ProfileError("INVALID_VALUE", `job entries need an http(s) URL, got ${JSON.stringify(value)}`);
    }
  }
  return value;
}

export async function blacklistAdd(name: string, type: BlacklistType, rawValue: string, reason?: string) {
  const value = checkValue(type, rawValue);
  const jobReason = reason?.trim() || DEFAULT_JOB_REASON;
  const { changed, result } = await updateProfileFile(name, "blacklist", (doc) =>
    type === "job" ? addJob(doc, value, jobReason) : addToStringList(doc, LIST_KEY[type], value),
  );
  return { ok: true, name, type, value, ...(type === "job" ? { reason: jobReason } : {}), status: result, changed };
}

export async function blacklistRemove(name: string, type: BlacklistType, rawValue: string) {
  const value = checkValue(type, rawValue);
  const { changed, result } = await updateProfileFile(name, "blacklist", (doc) =>
    type === "job" ? removeJob(doc, value) : removeFromStringList(doc, LIST_KEY[type], value),
  );
  return { ok: true, name, type, value, status: result, changed };
}

function typeOption(): Option {
  return new Option("--type <type>", "entry type").choices(BLACKLIST_TYPES).makeOptionMandatory();
}

export function register(program: Command): void {
  const blacklist = program.command("blacklist").description("Company, job and keyword blacklists (blacklist.yaml).");

  blacklist
    .command("add")
    .description("Add an entry. Adding an existing entry is a no-op. Job entries are stored as {url, reason}.")
    .argument("<name>", "profile name")
    .addOption(typeOption())
    .requiredOption("--value <value>", "company name, job URL or keyword")
    .option("--reason <reason>", `why a job is blacklisted (default: ${DEFAULT_JOB_REASON})`)
    .action((name: string, opts: { type: BlacklistType; value: string; reason?: string }) =>
      profileAction(async () => {
        printJson(await blacklistAdd(name, opts.type, opts.value, opts.reason));
      }),
    );

  blacklist
    .command("remove")
    .description("Remove an entry. Removing a missing entry is a no-op.")
    .argument("<name>", "profile name")
    .addOption(typeOption())
    .requiredOption("--value <value>", "company name, job URL or keyword")
    .action((name: string, opts: { type: BlacklistType; value: string }) =>
      profileAction(async () => {
        printJson(await blacklistRemove(name, opts.type, opts.value));
      }),
    );
}
