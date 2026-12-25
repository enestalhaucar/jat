"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getProfileContext } from "@/app/current-profile";
import { detailHref, parseListHref, withParams } from "@/core/dashboard/lists";
import { getDb } from "@/io/db/client";
import { markAppliedByOwner, resolveUncertainSubmit, setStatus, type ActionOutcome } from "@/io/dashboard/application-actions";

function field(fd: FormData, key: string): string {
  const v = fd.get(key);
  return typeof v === "string" ? v : "";
}

async function finish(formData: FormData, run: (profile: string, id: number) => Promise<ActionOutcome>): Promise<never> {
  const appId = field(formData, "app");
  const { current } = await getProfileContext();
  const id = /^[0-9]{1,15}$/.test(appId) ? Number(appId) : NaN;
  // The list this page was opened from, with its filters; the page keeps showing the way back to it.
  const back = parseListHref(formData.get("list"))?.href ?? "/applications";
  if (!current || !Number.isSafeInteger(id)) redirect(withParams(back, { err: "Başvuru bulunamadı." }));
  const base = detailHref(id, back);
  const outcome = await run(current, id);
  revalidatePath("/applications", "layout");
  if (!outcome.ok) redirect(withParams(base, { err: outcome.error }));
  redirect(withParams(base, { msg: outcome.message }));
}

/** Picks a status for an application (state machine decides; illegal changes come back as an error message). */
export async function setStatusAction(formData: FormData): Promise<void> {
  await finish(formData, (profile, id) => setStatus(getDb(), profile, id, field(formData, "status")));
}

/** blocked + UNCERTAIN_SUBMIT: "Başvuruldu say" / "Tekrar kuyruğa al" / "Atla". */
export async function resolveUncertainAction(formData: FormData): Promise<void> {
  await finish(formData, (profile, id) => resolveUncertainSubmit(getDb(), profile, id, field(formData, "choice")));
}

/** blocked / queued: "Kendim başvurdum". */
export async function markAppliedAction(formData: FormData): Promise<void> {
  await finish(formData, (profile, id) => markAppliedByOwner(getDb(), profile, id));
}
