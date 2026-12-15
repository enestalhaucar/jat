"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getProfileContext } from "@/app/current-profile";
import { getDb } from "@/io/db/client";
import { reopenSite } from "@/io/dashboard/site-actions";

export async function reopenSiteAction(formData: FormData): Promise<void> {
  const site = formData.get("site");
  const { current } = await getProfileContext();
  if (!current || typeof site !== "string") redirect(`/?err=${encodeURIComponent("Site bulunamadı.")}`);
  const outcome = reopenSite(getDb(), current, site);
  revalidatePath("/");
  if (!outcome.ok) redirect(`/?err=${encodeURIComponent(outcome.error)}`);
  redirect(`/?msg=${encodeURIComponent(outcome.message)}`);
}
