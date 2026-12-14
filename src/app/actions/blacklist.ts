"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getProfileContext } from "@/app/current-profile";
import { changeBlacklist, isBlacklistType } from "@/io/profile/settings-form";

function field(fd: FormData, key: string): string {
  const v = fd.get(key);
  return typeof v === "string" ? v : "";
}

async function run(op: "add" | "remove", fd: FormData): Promise<void> {
  const { current } = await getProfileContext();
  const type = field(fd, "type");
  if (!current || !isBlacklistType(type)) redirect("/blacklist?err=invalid");
  const outcome = await changeBlacklist(current, op, type, field(fd, "value"), field(fd, "reason"));
  revalidatePath("/blacklist");
  if (!outcome.ok) redirect(`/blacklist?err=${encodeURIComponent(outcome.error)}`);
  redirect(`/blacklist?msg=${outcome.status}`);
}

export async function addBlacklistAction(formData: FormData): Promise<void> {
  await run("add", formData);
}

export async function removeBlacklistAction(formData: FormData): Promise<void> {
  await run("remove", formData);
}
