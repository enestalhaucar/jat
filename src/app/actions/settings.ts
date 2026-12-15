"use server";

import { revalidatePath } from "next/cache";
import { getProfileContext } from "@/app/current-profile";
import { TEMPLATE_PROFILE } from "@/io/profile/create";
import { saveSettings, type SettingsState } from "@/io/profile/settings-form";

/** Saves the settings form for the current profile; errors come back per field, nothing is written when invalid. */
export async function saveSettingsAction(_prev: SettingsState, formData: FormData): Promise<SettingsState> {
  const { current } = await getProfileContext();
  if (!current) return { status: "error", errors: {}, message: "Profil seçili değil" };
  if (current === TEMPLATE_PROFILE) {
    // profiles/example is tracked by git: personal data must not be written there.
    return { status: "error", errors: {}, message: "Örnek profil değiştirilmez. Önce Genel bakış'tan kendi profilini oluştur." };
  }
  const state = await saveSettings(current, formData);
  if (state.status === "saved") revalidatePath("/", "layout");
  return state;
}
