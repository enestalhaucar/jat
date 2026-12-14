"use server";

import { revalidatePath } from "next/cache";
import { getProfileContext } from "@/app/current-profile";
import { saveSettings, type SettingsState } from "@/io/profile/settings-form";

/** Saves the settings form for the current profile; errors come back per field, nothing is written when invalid. */
export async function saveSettingsAction(_prev: SettingsState, formData: FormData): Promise<SettingsState> {
  const { current } = await getProfileContext();
  if (!current) return { status: "error", errors: {}, message: "Profil seçili değil" };
  const state = await saveSettings(current, formData);
  if (state.status === "saved") revalidatePath("/", "layout");
  return state;
}
