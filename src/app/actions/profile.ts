"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { runDashboardPreflight } from "@/io/preflight";
import { createProfile } from "@/io/profile/create";
import { ProfileError } from "@/io/profile/errors";
import { listProfiles, PROFILE_COOKIE } from "@/io/profile/current";
import { isValidProfileName } from "@/io/profile/names";

async function remember(name: string): Promise<void> {
  (await cookies()).set(PROFILE_COOKIE, name, {
    httpOnly: true,
    sameSite: "strict",
    path: "/",
  });
  revalidatePath("/", "layout");
}

/** Remembers the picked profile. Only a valid name of a listed profile is stored. */
export async function setProfileAction(formData: FormData): Promise<void> {
  const name = formData.get("profile");
  if (!isValidProfileName(name) || !listProfiles().includes(name)) return;
  await remember(name);
}

export interface CreateProfileState {
  /** What was typed, to show it again next to the error. */
  name: string;
  error?: string;
}

function createError(err: ProfileError, name: string): string {
  switch (err.code) {
    case "INVALID_PROFILE_NAME":
      return "Profil adı yalnızca küçük harf (a-z), rakam ve - içerebilir; Türkçe karakter ve boşluk olmaz. Örnek: ayse";
    case "PROFILE_EXISTS":
      return `"${name}" adı kullanılıyor. Var olan profilin üzerine yazılmaz; başka bir ad seç.`;
    case "TEMPLATE_MISSING":
      return "Şablon (profiles/example) eksik. Repoyu yeniden çekip tekrar dene.";
    default:
      return `Profil oluşturulamadı: ${err.message}`;
  }
}

/** Creates profiles/<name>/ from the template, switches to it and opens its checklist. */
export async function createProfileAction(_prev: CreateProfileState, formData: FormData): Promise<CreateProfileState> {
  const raw = formData.get("name");
  const name = typeof raw === "string" ? raw.trim() : "";
  try {
    await createProfile(name);
  } catch (err) {
    if (err instanceof ProfileError) return { name, error: createError(err, name) };
    throw err;
  }
  try {
    await runDashboardPreflight(name); // so the checklist starts with what is missing
  } catch {
    // the checklist then says "not checked yet"
  }
  await remember(name);
  redirect("/");
}
