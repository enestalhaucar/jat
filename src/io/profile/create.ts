import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ProfileFileKind } from "@/core/profile/schema";
import { jatRoot, profileDir, profilesDir } from "@/io/paths";
import { parsePath, setAtPath } from "@/io/profile/edit";
import { ProfileError } from "@/io/profile/errors";
import { parseProfileFile, parseYaml } from "@/io/profile/load";
import { PROFILE_FILES, profileDirFor } from "@/io/profile/names";
import { renderEdited } from "@/io/profile/render";

/**
 * New profile (dashboard start page and `jat profile create`): the three YAML files of
 * profiles/example and an empty cv/ folder. An allow-list, so neither the invented person's CV nor
 * any .env can ever come along.
 *
 * The template's answers about a person ("1 ay" notice, "Tamamlandı" military service, Java, 3
 * years) look real and preflight cannot tell them from the owner's, so a new profile starts with
 * them empty: preflight then lists each one until the owner fills it in (RULES §1.1).
 */

export const TEMPLATE_PROFILE = "example";

const BLANKS: Partial<Record<ProfileFileKind, readonly (readonly [path: string, value: unknown])[]>> = {
  profile: [
    ["name", ""],
    ["email", ""],
    ["email_aliases", []],
    ["phone", ""],
    ["city", ""],
    ["linkedin", ""],
    ["github", ""],
    ["current_employer", ""],
    ["roles.primary", []],
    ["roles.secondary", []],
    ["tech.core", []],
    ["tech.familiar", []],
    ["experience.years", 0],
    ["work_authorization", []],
  ],
  answers: [
    ["notice_period", ""],
    ["military_service", ""],
    ["driving_license", ""],
    ["earliest_start_date", ""],
  ],
};

/** profile.yaml last: a folder without it is not listed, so a half-made profile is never shown. */
const WRITE_ORDER: readonly ProfileFileKind[] = ["blacklist", "answers", "profile"];

export interface CreatedProfile {
  name: string;
  /** Absolute path of profiles/<name>. */
  dir: string;
}

async function readTemplate(kind: ProfileFileKind): Promise<string> {
  for (const dir of [profileDir(TEMPLATE_PROFILE), path.join(jatRoot(), "profiles", TEMPLATE_PROFILE)]) {
    try {
      return await readFile(path.join(dir, PROFILE_FILES[kind]), "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
  }
  throw new ProfileError("TEMPLATE_MISSING", `profiles/${TEMPLATE_PROFILE}/${PROFILE_FILES[kind]} not found`);
}

async function newFileText(kind: ProfileFileKind): Promise<string> {
  const template = await readTemplate(kind);
  const { doc, error } = parseYaml(template);
  if (error) throw new ProfileError("YAML_PARSE_ERROR", `template ${PROFILE_FILES[kind]} is not valid YAML: ${error}`);
  for (const [key, value] of BLANKS[kind] ?? []) setAtPath(doc, parsePath(key), value);
  const text = renderEdited(template, doc);
  const parsed = parseProfileFile(kind, text);
  if (!parsed.ok) {
    throw new ProfileError("VALIDATION_FAILED", `template ${PROFILE_FILES[kind]} is not valid`, { issues: parsed.issues });
  }
  return text;
}

/** Creates profiles/<name>/. Throws PROFILE_EXISTS when anything is already there; never overwrites. */
export async function createProfile(name: string): Promise<CreatedProfile> {
  const dir = profileDirFor(name);
  if (name.startsWith("-")) {
    throw new ProfileError("INVALID_PROFILE_NAME", `invalid profile name ${JSON.stringify(name)}: it cannot start with "-"`);
  }
  const exists = () => new ProfileError("PROFILE_EXISTS", `profile ${JSON.stringify(name)} already exists; nothing was changed`, { name });
  if (name === TEMPLATE_PROFILE) throw exists();

  const texts = new Map<ProfileFileKind, string>();
  for (const kind of WRITE_ORDER) texts.set(kind, await newFileText(kind));

  await mkdir(profilesDir(), { recursive: true });
  try {
    await mkdir(dir, { mode: 0o700 }); // exclusive: the one check that cannot race
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") throw exists();
    throw err;
  }
  try {
    await mkdir(path.join(dir, "cv"));
    for (const [kind, text] of texts) await writeFile(path.join(dir, PROFILE_FILES[kind]), text, { flag: "wx" });
  } catch (err) {
    await rm(dir, { recursive: true, force: true }); // ours: the exclusive mkdir above made it
    throw err;
  }
  return { name, dir };
}
