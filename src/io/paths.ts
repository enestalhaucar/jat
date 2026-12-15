import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

/**
 * Filesystem layout. Every function reads the environment at call time so tests
 * (and parallel arms) can point JAT_* at temporary locations per test.
 *
 * JAT_ROOT      repo root (default: nearest ancestor of cwd whose package.json is named "jat")
 * JAT_DATA_DIR  database and application records (default: <root>/data)
 * JAT_DB        SQLite file (default: <data>/jat.db)
 * JAT_PROFILES_DIR  profile folders (default: <root>/profiles)
 * JAT_CONFIG_DIR  mailbox passwords, outside the repo (default: ~/.config/jat)
 */

const PACKAGE_NAME = "jat";

function findRepoRoot(start: string): string {
  let dir = path.resolve(start);
  for (;;) {
    const pkg = path.join(dir, "package.json");
    if (existsSync(pkg)) {
      try {
        const parsed = JSON.parse(readFileSync(pkg, "utf8")) as { name?: unknown };
        if (parsed.name === PACKAGE_NAME) return dir;
      } catch {
        // unreadable package.json: keep walking up
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) return path.resolve(start);
    dir = parent;
  }
}

function fromEnv(name: string): string | undefined {
  const value = process.env[name];
  return value && value.trim() !== "" ? path.resolve(value) : undefined;
}

export function jatRoot(): string {
  return fromEnv("JAT_ROOT") ?? findRepoRoot(process.cwd());
}

export function dataDir(): string {
  return fromEnv("JAT_DATA_DIR") ?? path.join(jatRoot(), "data");
}

export function dbPath(): string {
  return fromEnv("JAT_DB") ?? path.join(dataDir(), "jat.db");
}

export function profilesDir(): string {
  return fromEnv("JAT_PROFILES_DIR") ?? path.join(jatRoot(), "profiles");
}

export function profileDir(name: string): string {
  return path.join(profilesDir(), name);
}

export function configDir(): string {
  return fromEnv("JAT_CONFIG_DIR") ?? path.join(homedir(), ".config", "jat");
}

export function migrationsDir(): string {
  return path.join(jatRoot(), "src", "io", "db", "migrations");
}
