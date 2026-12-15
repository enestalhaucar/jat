"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getProfileContext } from "@/app/current-profile";
import { linkMailByOwner, syncNow } from "@/io/dashboard/inbox-actions";
import { parseInboxTab } from "@/io/dashboard/inbox";
import type { ActionOutcome } from "@/io/dashboard/application-actions";

function id(formData: FormData, key: string): number {
  const raw = formData.get(key);
  return typeof raw === "string" && /^[0-9]{1,15}$/.test(raw) ? Number(raw) : NaN;
}

function back(formData: FormData, outcome: ActionOutcome): never {
  const raw = formData.get("tab");
  const tab = parseInboxTab(typeof raw === "string" ? raw : undefined);
  const key = outcome.ok ? "msg" : "err";
  const text = outcome.ok ? outcome.message : outcome.error;
  revalidatePath("/inbox");
  revalidatePath("/applications", "layout");
  revalidatePath("/");
  redirect(`/inbox?tab=${tab}&${key}=${encodeURIComponent(text)}`);
}

export async function linkMailAction(formData: FormData): Promise<void> {
  const { current } = await getProfileContext();
  const emailId = id(formData, "email");
  const appId = id(formData, "application");
  if (!current) back(formData, { ok: false, error: "Profil bulunamadı." });
  if (!Number.isSafeInteger(emailId)) back(formData, { ok: false, error: "Mail bulunamadı." });
  if (!Number.isSafeInteger(appId)) back(formData, { ok: false, error: "Bir başvuru seç." });
  const { outcome } = await linkMailByOwner(current, emailId, appId);
  back(formData, outcome);
}

export async function syncMailAction(formData: FormData): Promise<void> {
  const { current } = await getProfileContext();
  if (!current) back(formData, { ok: false, error: "Profil bulunamadı." });
  back(formData, await syncNow(current));
}
