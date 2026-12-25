"use server";

import { spawn } from "node:child_process";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { jatRoot } from "@/io/paths";

/**
 * "Güncelle". Runs `jat update apply` as a process of its own: when the new files make the dashboard
 * restart itself, the installation still finishes.
 */
function runApply(): Promise<{ ok: boolean; message: string }> {
  return new Promise((resolve) => {
    const child = spawn("pnpm", ["-s", "jat", "update", "apply"], { cwd: jatRoot(), detached: true, stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    child.stdout.on("data", (d: Buffer) => (out += d.toString()));
    child.on("error", () => resolve({ ok: false, message: "Güncelleme başlatılamadı. Terminalde dene: pnpm -s jat update apply" }));
    child.on("close", () => {
      try {
        const answer = JSON.parse(out.trim().split("\n").at(-1) ?? "") as { ok?: boolean; to?: string; error?: string };
        if (answer.ok) resolve({ ok: true, message: `JAT ${answer.to} sürümüne güncellendi. Şimdi paneli kapatıp yeniden aç (pnpm dev).` });
        else resolve({ ok: false, message: answer.error ?? "Güncelleme yapılamadı." });
      } catch {
        resolve({ ok: false, message: "Güncelleme yapılamadı. Terminalde dene: pnpm -s jat update apply" });
      }
    });
  });
}

export async function applyUpdateAction(): Promise<void> {
  const { ok, message } = await runApply();
  revalidatePath("/", "layout");
  redirect(`/?${ok ? "msg" : "err"}=${encodeURIComponent(message)}`);
}
