import { cookies } from "next/headers";
import { listProfiles, PROFILE_COOKIE, resolveCurrentProfile } from "@/io/profile/current";

export interface ProfileContext {
  profiles: string[];
  current: string | null;
}

/** Profiles and the current one (cookie, validated; falls back to the first). Server components only. */
export async function getProfileContext(): Promise<ProfileContext> {
  const profiles = listProfiles();
  const cookie = (await cookies()).get(PROFILE_COOKIE)?.value;
  return { profiles, current: resolveCurrentProfile(cookie, profiles) };
}
