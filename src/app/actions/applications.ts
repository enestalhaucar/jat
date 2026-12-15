"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getProfileContext } from "@/app/current-profile";
import { getDb } from "@/io/db/client";
import { markAppliedByOwner, resolveUncertainSubmit, setStatus, type ActionOutcome } from "@/io/dashboard/application-actions";

function field(fd: FormData, key: string): string {
  const v = fd.get(key);
  return typeof v === "string" ? v : "";
}

async function finish(appId: string, run: (profile: string, id: number) => Promise<ActionOutcome>): Promise<never> {
  const base = `/applications/${encodeURIComponent(appId)}`;
  const { current } = await getProfileContext();
  const id = /^[0-9]{1,15}$/.test(appId) ? Number(appId) : NaN;
  if (!current || !Number.isSafeInteger(id)) redirect(`${base}?err=${encodeURIComponent("Başvuru bulunamadı.")}`);
  const outcome = await run(current, id);
  revalidatePath("/applications", "layout");
  if (!outcome.ok) redirect(`${base}?err=${encodeURIComponent(outcome.error)}`);
  redirect(`${base}?msg=${encodeURIComponent(outcome.message)}`);
}

/** Picks a status for an application (state machine decides; illegal changes come back as an error message). */
export async function setStatusAction(formData: FormData): Promise<void> {
  const appId = field(formData, "app");
  await finish(appId, (profile, id) => setStatus(getDb(), profile, id, field(formData, "status")));
}

/** blocked + UNCERTAIN_SUBMIT: "Başvuruldu say" / "Tekrar kuyruğa al" / "Atla". */
export async function resolveUncertainAction(formData: FormData): Promise<void> {
  const appId = field(formData, "app");
  await finish(appId, (profile, id) => resolveUncertainSubmit(getDb(), profile, id, field(formData, "choice")));
}

/** blocked / queued: "Kendim başvurdum". */
export async function markAppliedAction(formData: FormData): Promise<void> {
  await finish(field(formData, "app"), (profile, id) => markAppliedByOwner(getDb(), profile, id));
}
