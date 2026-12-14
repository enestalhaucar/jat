import { existsSync, readdirSync, type Dirent } from "node:fs";
import path from "node:path";
import { profilesDir } from "@/io/paths";
import { isValidProfileName, PROFILE_FILES } from "@/io/profile/names";

/** Cookie that remembers the profile picked in the dashboard (httpOnly, set by a server action). */
export const PROFILE_COOKIE = "jat_profile";

/** The template profile; hidden once the owner has a profile of their own. */
const EXAMPLE_PROFILE = "example";

/**
 * Profiles the dashboard can show: subfolders of the profiles dir with a valid name that contain
 * profile.yaml. `example` is left out unless it is the only one. Sorted by name.
 */
export function listProfiles(): string[] {
  const root = profilesDir();
  let entries: Dirent[];
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const names = entries
    .filter((e) => e.isDirectory() && isValidProfileName(e.name))
    .filter((e) => existsSync(path.join(root, e.name, PROFILE_FILES.profile)))
    .map((e) => e.name)
    .sort();
  const own = names.filter((n) => n !== EXAMPLE_PROFILE);
  return own.length > 0 ? own : names;
}

/**
 * The profile to show: the cookie value when it is a valid name of a listed profile, else the
 * first profile, else null (no profile at all). An invalid or unknown cookie is ignored.
 */
export function resolveCurrentProfile(cookieValue: string | undefined | null, profiles: string[] = listProfiles()): string | null {
  if (cookieValue && isValidProfileName(cookieValue) && profiles.includes(cookieValue)) return cookieValue;
  return profiles[0] ?? null;
}
