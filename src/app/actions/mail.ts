"use server";

import { revalidatePath } from "next/cache";
import { getProfileContext } from "@/app/current-profile";
import { type MailFormState, removeMailPassword, saveMailSettings } from "@/io/dashboard/mail-settings";
import { TEMPLATE_PROFILE } from "@/io/profile/create";

/**
 * The password arrives in the FormData only: never as an argument of its own (next dev can print
 * those), and never in what is returned.
 */

const NO_PROFILE: MailFormState = { status: "error", errors: {}, message: "Profil seçili değil." };

const TEMPLATE_ONLY: MailFormState = {
  status: "error",
  errors: {},
  message: "Örnek profile e-posta bağlanmaz. Önce Genel bakış'tan kendi profilini oluştur.",
};

/** Both buttons of the card, so that only the last answer is on the page. */
export async function mailCardAction(_prev: MailFormState, formData: FormData): Promise<MailFormState> {
  const { current } = await getProfileContext();
  if (!current) return NO_PROFILE;
  // profiles/example is tracked by git: the owner's address must not be written there.
  if (current === TEMPLATE_PROFILE) return TEMPLATE_ONLY;
  const state = formData.get("intent") === "delete-password" ? await removeMailPassword(current) : await saveMailSettings(current, formData);
  revalidatePath("/", "layout");
  return state;
}
