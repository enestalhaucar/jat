import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Command } from "commander";
import { CliError, printJson } from "@/cli/output";
import { jatRoot } from "@/io/paths";

export const HOOK_MARKER = "# jat-pre-commit-hook";
const CODE_DIR_PLACEHOLDER = "__JAT_CODE_DIR__";

/** Root of the jat code (where scripts/ and package.json live), independent of JAT_ROOT. */
function codeDir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
}

function hookPath(root: string): string {
  const r = spawnSync("git", ["rev-parse", "--git-path", "hooks"], { cwd: root, encoding: "utf8" });
  if (r.error || r.status !== 0) {
    throw new CliError("NOT_GIT_REPO", `${root} bir git deposu değil: kanca kurulamaz.`);
  }
  return path.join(path.resolve(root, r.stdout.trim()), "pre-commit");
}

function isOurs(file: string): boolean {
  return readFileSync(file, "utf8").includes(HOOK_MARKER);
}

export function installHook(root: string = jatRoot()) {
  const target = hookPath(root);
  if (existsSync(target) && !isOurs(target)) {
    throw new CliError(
      "HOOK_EXISTS",
      `${target} zaten var ve bu kanca bize ait değil; üzerine yazılmadı. ` +
        `Elle birleştir: kancanın içinden "JAT_ROOT=$(git rev-parse --show-toplevel) pnpm -s --dir ${codeDir()} jat doctor --staged" komutunu çalıştır ` +
        `(sıfırdan farklı çıkışta commit'i reddet), ya da mevcut kancayı kaldırıp tekrar dene.`,
      { path: target },
    );
  }
  const script = readFileSync(path.join(codeDir(), "scripts", "pre-commit"), "utf8").replace(CODE_DIR_PLACEHOLDER, codeDir());
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, script);
  chmodSync(target, 0o755);
  return { ok: true, installed: true, path: target };
}

export function uninstallHook(root: string = jatRoot()) {
  const target = hookPath(root);
  if (!existsSync(target)) return { ok: true, removed: false, path: target };
  if (!isOurs(target)) {
    throw new CliError("HOOK_NOT_OURS", `${target} bize ait değil; silinmedi.`, { path: target });
  }
  rmSync(target);
  return { ok: true, removed: true, path: target };
}

export function register(program: Command): void {
  const hooks = program.command("hooks").description("Git hooks that keep personal data out of commits.");

  hooks
    .command("install")
    .description("Install .git/hooks/pre-commit (rejects staged profiles/, .env, data/, *.db). Never overwrites a foreign hook.")
    .action(() => {
      printJson(installHook());
    });

  hooks
    .command("uninstall")
    .description("Remove the pre-commit hook, only if jat installed it.")
    .action(() => {
      printJson(uninstallHook());
    });
}
