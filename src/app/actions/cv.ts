"use server";

import { revalidatePath } from "next/cache";
import { getProfileContext } from "@/app/current-profile";
import { MAX_CV_BYTES, tooBig } from "@/core/cv/upload";
import { CvSettings } from "@/core/profile/schema";
import { type CvNotice, rebuildCv, saveCvSettings, uploadCv } from "@/io/dashboard/cv-actions";
import { confirmLinkedinCv } from "@/io/dashboard/linkedin-cv";
import { getDb } from "@/io/db/client";
import { TEMPLATE_PROFILE } from "@/io/profile/create";

/**
 * The form carries the profile it was drawn for: with two tabs open, the cookie may have moved to
 * another profile, and this CV must not land there.
 */
async function profileOf(formData: FormData): Promise<string | null> {
  const { current } = await getProfileContext();
  return current !== null && formData.get("profile") === current ? current : null;
}

const PROFILE_CHANGED: CvNotice = { tone: "error", text: "Seçili profil değişmiş. Sayfayı yenileyip yeniden dene." };

export async function uploadCvAction(_prev: CvNotice | null, formData: FormData): Promise<CvNotice> {
  const profile = await profileOf(formData);
  if (!profile) return PROFILE_CHANGED;
  const file = formData.get("cv");
  if (!(file instanceof File)) return { tone: "error", text: "Bir dosya seç." };
  if (file.size > MAX_CV_BYTES) return { tone: "error", text: tooBig().message_tr };
  const notice = await uploadCv(profile, { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }, { db: getDb() });
  revalidatePath("/", "layout");
  return notice;
}

export async function rebuildCvAction(formData: FormData): Promise<void> {
  const profile = await profileOf(formData);
  if (profile) await rebuildCv(profile, { db: getDb() });
  revalidatePath("/", "layout");
}

export async function confirmLinkedinCvAction(_prev: CvNotice | null, formData: FormData): Promise<CvNotice> {
  const profile = await profileOf(formData);
  if (!profile) return PROFILE_CHANGED;
  const notice = confirmLinkedinCv(getDb(), profile, { name: String(formData.get("name")), hash: String(formData.get("hash")) });
  revalidatePath("/", "layout");
  return notice;
}

export async function saveCvSettingsAction(_prev: CvNotice | null, formData: FormData): Promise<CvNotice> {
  const profile = await profileOf(formData);
  if (!profile) return PROFILE_CHANGED;
  // profiles/example is tracked by git.
  if (profile === TEMPLATE_PROFILE) return { tone: "error", text: "Örnek profil değiştirilmez. Önce kendi profilini oluştur." };
  const settings = CvSettings.safeParse({ mode: formData.get("mode"), max_pages: Number(formData.get("max_pages")) });
  if (!settings.success) return { tone: "error", text: "Bir seçenek seç." };
  const notice = await saveCvSettings(profile, settings.data, { db: getDb() });
  revalidatePath("/", "layout");
  return notice;
}
