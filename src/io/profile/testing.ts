import { spawn, spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/** Tracked example profile; tests must never write into it. */
export const EXAMPLE_DIR = path.resolve("profiles/example");

export interface TempProfiles {
  root: string;
  profilesDir: string;
  /** JAT_CONFIG_DIR: where the mailbox password goes. Not created here. */
  configDir: string;
  dir(name?: string): string;
  cleanup(): void;
}

const TSX = path.resolve("node_modules/.bin/tsx");
const CLI = path.resolve("src/cli/index.ts");

export interface CliRun {
  status: number | null;
  stdout: string;
  json: Record<string, unknown>;
}

function lastJson(stdout: string): Record<string, unknown> {
  return JSON.parse(stdout.trim().split("\n").at(-1) ?? "null") as Record<string, unknown>;
}

/** Runs the real CLI entry (tsx src/cli/index.ts) against a profiles dir. */
export function runJat(args: string[], profilesDir: string): CliRun {
  const r = spawnSync(TSX, [CLI, ...args], {
    encoding: "utf8",
    env: { ...process.env, JAT_PROFILES_DIR: profilesDir },
    timeout: 60_000,
  });
  return { status: r.status, stdout: r.stdout, json: lastJson(r.stdout) };
}

export function runJatAsync(args: string[], profilesDir: string): Promise<CliRun> {
  return new Promise((resolve, reject) => {
    const child = spawn(TSX, [CLI, ...args], { env: { ...process.env, JAT_PROFILES_DIR: profilesDir } });
    let stdout = "";
    child.stdout.on("data", (d: Buffer) => (stdout += d.toString("utf8")));
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout, json: lastJson(stdout) }));
  });
}

/**
 * Copies profiles/example into a temp profiles dir and points JAT_PROFILES_DIR (and JAT_CONFIG_DIR, JAT_DATA_DIR) at it.
 * Test-only helper (not a CLI command; lives here so every profile test shares it).
 */
export function useTempProfiles(names: string[] = ["example"]): TempProfiles {
  const root = mkdtempSync(path.join(os.tmpdir(), "jat-profiles-"));
  const profilesDir = path.join(root, "profiles");
  for (const name of names) cpSync(EXAMPLE_DIR, path.join(profilesDir, name), { recursive: true });
  const previous = process.env.JAT_PROFILES_DIR;
  process.env.JAT_PROFILES_DIR = profilesDir;
  const configDir = path.join(root, "config");
  const previousConfig = process.env.JAT_CONFIG_DIR;
  process.env.JAT_CONFIG_DIR = configDir;
  // A CV build is kept in the data dir: never in the owner's own, whatever the test forgot to set.
  const ownData = process.env.JAT_DATA_DIR === undefined ? path.join(root, "data") : undefined;
  if (ownData) process.env.JAT_DATA_DIR = ownData;
  return {
    root,
    profilesDir,
    configDir,
    dir: (name = "example") => path.join(profilesDir, name),
    cleanup() {
      if (previous === undefined) delete process.env.JAT_PROFILES_DIR;
      else process.env.JAT_PROFILES_DIR = previous;
      if (previousConfig === undefined) delete process.env.JAT_CONFIG_DIR;
      else process.env.JAT_CONFIG_DIR = previousConfig;
      if (ownData && process.env.JAT_DATA_DIR === ownData) delete process.env.JAT_DATA_DIR;
      rmSync(root, { recursive: true, force: true });
    },
  };
}
