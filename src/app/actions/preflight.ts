"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getProfileContext } from "@/app/current-profile";
import { runDashboardPreflight } from "@/io/preflight";

/** "Yeniden kontrol et": the same full preflight as `jat preflight`. It only checks; nothing is started. */
export async function runPreflightAction(): Promise<void> {
  const { current } = await getProfileContext();
  if (!current) redirect("/");
  let failed = false;
  try {
    await runDashboardPreflight(current);
  } catch {
    failed = true;
  }
  revalidatePath("/", "layout");
  if (failed) redirect(`/?err=${encodeURIComponent(`Ön kontrol çalışamadı. Terminalde dene: pnpm -s jat preflight ${current}`)}`);
}
