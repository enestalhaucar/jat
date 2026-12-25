import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { jatRoot } from "@/io/paths";
import { currentVersion, OFFICIAL_REPO } from "@/io/update/check";

/**
 * Updates this copy of JAT to the official main branch, only when the owner asks. It moves forward
 * or refuses: no merge, no stash, nothing of the owner's is overwritten. profiles/ and data/ are not
 * in git, so they are not touched.
 */

export type UpdateErrorCode = "UPDATE_NOT_A_CLONE" | "UPDATE_NOT_ON_MAIN" | "UPDATE_LOCAL_CHANGES" | "UPDATE_DOWNLOAD_FAILED" | "UPDATE_DIVERGED" | "UPDATE_INSTALL_FAILED";

export type UpdateResult =
  | { ok: true; from: string; to: string; changed: boolean }
  | { ok: false; code: UpdateErrorCode; error: string; files?: string[] };

export interface ApplyOptions {
  root?: string;
  repo?: string;
  /** Installs the packages; true when it worked. */
  install?: (root: string) => boolean;
}

function pnpmInstall(root: string): boolean {
  const r = spawnSync("pnpm", ["install", "--frozen-lockfile"], { cwd: root, encoding: "utf8", timeout: 5 * 60_000, env: { ...process.env, CI: "true" } });
  return !r.error && r.status === 0;
}

export function applyUpdate(opts: ApplyOptions = {}): UpdateResult {
  const root = opts.root ?? jatRoot();
  const git = (...args: string[]) => {
    const r = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", timeout: 2 * 60_000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
    return { ok: !r.error && r.status === 0, out: (r.stdout ?? "").trimEnd() };
  };
  const fail = (code: UpdateErrorCode, error: string, files?: string[]): UpdateResult => ({ ok: false, code, error, ...(files ? { files } : {}) });

  if (!existsSync(path.join(root, ".git"))) {
    return fail("UPDATE_NOT_A_CLONE", "Bu klasör git ile indirilmemiş (ZIP olabilir), kendi kendine güncellenemez. JAT'ı git clone ile indirip profiles/ ve data/ klasörlerini yeni kopyaya taşı.");
  }
  if (git("rev-parse", "--abbrev-ref", "HEAD").out !== "main") {
    return fail("UPDATE_NOT_ON_MAIN", "Bu kopya main dalında değil. Kendi dalında çalışıyorsan güncellemeyi git ile kendin al.");
  }
  const status = git("status", "--porcelain", "--untracked-files=no");
  if (!status.ok || status.out !== "") {
    const files = status.out.split("\n").filter(Boolean).map((l) => l.slice(3));
    return fail("UPDATE_LOCAL_CHANGES", "JAT'ın dosyalarında kaydedilmemiş değişiklik var, üzerine yazılmadı. Önce onları commit'le veya geri al.", files);
  }
  if (!git("fetch", "--quiet", "--no-tags", opts.repo ?? OFFICIAL_REPO, "main").ok) {
    return fail("UPDATE_DOWNLOAD_FAILED", "Güncelleme indirilemedi. İnternet bağlantını kontrol edip tekrar dene.");
  }
  const from = currentVersion(root);
  const before = git("rev-parse", "HEAD").out;
  if (!git("merge", "--ff-only", "--quiet", "FETCH_HEAD").ok) {
    return fail("UPDATE_DIVERGED", "Bu kopyada resmi sürümde olmayan commit'ler var ya da yeni gelen bir dosya buradakiyle çakışıyor. Hiçbir şey değişmedi; git ile kendin birleştir.");
  }
  // Also when nothing new came: an install that failed last time is finished by trying again.
  if (!(opts.install ?? pnpmInstall)(root)) {
    return fail("UPDATE_INSTALL_FAILED", "Yeni sürüm indi ama paketler kurulamadı. JAT klasöründe pnpm install çalıştır.");
  }
  return { ok: true, from, to: currentVersion(root), changed: git("rev-parse", "HEAD").out !== before };
}
