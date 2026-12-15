import { statSync } from "node:fs";
import path from "node:path";
import type { ProfileFileKind } from "@/core/profile/schema";
import { profilesDir } from "@/io/paths";
import { ProfileError } from "@/io/profile/errors";

export const PROFILE_NAME_RE = /^[a-z0-9-]+$/;
const MAX_NAME_LENGTH = 64;

export const PROFILE_FILES: Record<ProfileFileKind, string> = {
  profile: "profile.yaml",
  answers: "answers.yaml",
  blacklist: "blacklist.yaml",
};

export function isValidProfileName(name: unknown): name is string {
  return typeof name === "string" && name.length <= MAX_NAME_LENGTH && PROFILE_NAME_RE.test(name);
}

/** profiles/<name>, or INVALID_PROFILE_NAME. The regex alone rules out "/", "." and "..". */
export function profileDirFor(name: string): string {
  if (!isValidProfileName(name)) {
    throw new ProfileError(
      "INVALID_PROFILE_NAME",
      `invalid profile name ${JSON.stringify(name)}: use lower-case letters, digits and "-" only`,
    );
  }
  const root = path.resolve(profilesDir());
  const dir = path.resolve(root, name);
  if (path.dirname(dir) !== root) {
    throw new ProfileError("INVALID_PROFILE_NAME", `profile name ${JSON.stringify(name)} escapes the profiles dir`);
  }
  return dir;
}

/** Like profileDirFor, but the folder must exist. */
export function existingProfileDir(name: string): string {
  const dir = profileDirFor(name);
  let isDir = false;
  try {
    isDir = statSync(dir).isDirectory();
  } catch {
    isDir = false;
  }
  if (!isDir) throw new ProfileError("PROFILE_NOT_FOUND", `profile ${JSON.stringify(name)} not found`, { name });
  return dir;
}

export function profileFilePath(name: string, file: ProfileFileKind): string {
  return path.join(/*turbopackIgnore: true*/ existingProfileDir(name), PROFILE_FILES[file]);
}
