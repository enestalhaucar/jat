"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { listProfiles, PROFILE_COOKIE } from "@/io/profile/current";
import { isValidProfileName } from "@/io/profile/names";

/** Remembers the picked profile. Only a valid name of a listed profile is stored. */
export async function setProfileAction(formData: FormData): Promise<void> {
  const name = formData.get("profile");
  if (!isValidProfileName(name) || !listProfiles().includes(name)) return;
  (await cookies()).set(PROFILE_COOKIE, name, {
    httpOnly: true,
    sameSite: "strict",
    path: "/",
  });
  revalidatePath("/", "layout");
}
