"use server";

import { revalidatePath } from "next/cache";
import { getProfileContext } from "@/app/current-profile";
import { type MailFormState, removeMailPassword, saveMailSettings } from "@/io/dashboard/mail-settings";

/**
 * The password arrives in the FormData only: never as an argument of its own (next dev can print
 * those), and never in what is returned.
 */

const NO_PROFILE: MailFormState = { status: "error", errors: {}, message: "Profil seçili değil." };

/** Both buttons of the card, so that only the last answer is on the page. */
export async function mailCardAction(_prev: MailFormState, formData: FormData): Promise<MailFormState> {
  const { current } = await getProfileContext();
  if (!current) return NO_PROFILE;
  const state = formData.get("intent") === "delete-password" ? await removeMailPassword(current) : await saveMailSettings(current, formData);
  revalidatePath("/", "layout");
  return state;
}
