"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getProfileContext } from "@/app/current-profile";
import { parseListHref, withParams } from "@/core/dashboard/lists";
import { getDb } from "@/io/db/client";
import { approveQueued, rejectQueued, unapproveQueued } from "@/io/dashboard/queue-actions";
import { markAppliedByOwner, type ActionOutcome } from "@/io/dashboard/application-actions";

async function finish(formData: FormData, run: (profile: string, id: number) => Promise<ActionOutcome> | ActionOutcome): Promise<never> {
  const raw = formData.get("app");
  const appId = typeof raw === "string" ? raw : "";
  const list = parseListHref(formData.get("list"))?.href ?? "/queue";
  const { current } = await getProfileContext();
  const id = /^[0-9]{1,15}$/.test(appId) ? Number(appId) : NaN;
  if (!current || !Number.isSafeInteger(id)) redirect(withParams(list, { err: "Başvuru bulunamadı." }));
  const outcome = await run(current, id);
  revalidatePath("/queue");
  revalidatePath("/skipped");
  revalidatePath("/applications", "layout");
  if (!outcome.ok) redirect(withParams(list, { err: outcome.error }));
  redirect(withParams(list, { msg: outcome.message }));
}

export async function approveQueueAction(formData: FormData): Promise<void> {
  await finish(formData, (profile, id) => approveQueued(getDb(), profile, id));
}

export async function unapproveQueueAction(formData: FormData): Promise<void> {
  await finish(formData, (profile, id) => unapproveQueued(getDb(), profile, id));
}

export async function rejectQueueAction(formData: FormData): Promise<void> {
  await finish(formData, (profile, id) => rejectQueued(getDb(), profile, id));
}

/** "Kendim başvurdum": stays on the queue page, like the other two decisions. */
export async function markQueuedAppliedAction(formData: FormData): Promise<void> {
  await finish(formData, (profile, id) => markAppliedByOwner(getDb(), profile, id));
}
