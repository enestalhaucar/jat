import { randomUUID } from "node:crypto";
import { link, open, readFile, rename, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { ProfileError } from "@/io/profile/errors";

/**
 * A small exclusive lock file (profiles/<name>/.lock) shared by the CLI and the dashboard.
 * Hand-rolled instead of a dependency: one file, open(…, "wx") is atomic on local filesystems.
 *
 * - acquire: exclusive create; on EEXIST retry with capped exponential backoff + jitter
 * - stale:   older than staleMs, or written by a dead process on this host
 * - break:   the stale file is first renamed to a unique name (only one contender can win the rename),
 *            then checked to be the same lock that was judged stale; a fresh lock captured by mistake
 *            is linked back.
 */

export interface LockOptions {
  /** Give up after this long (PROFILE_LOCKED). Default 15 s, longer than staleMs so a stale lock is always broken. */
  timeoutMs?: number;
  /** A lock older than this is stale. Default 10 s; a profile write holds the lock for milliseconds. */
  staleMs?: number;
}

export const LOCK_FILE = ".lock";
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_STALE_MS = 10_000;

interface LockInfo {
  token?: string;
  pid?: number;
  host?: string;
  createdAt?: string;
}

export interface HeldLock {
  readonly path: string;
  readonly token: string;
  /** True while the lock file on disk is still ours. */
  stillHeld(): Promise<boolean>;
  release(): Promise<void>;
}

async function readInfo(file: string): Promise<LockInfo | undefined> {
  try {
    const parsed = JSON.parse(await readFile(file, "utf8")) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as LockInfo) : {};
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    return {}; // empty or half-written: owner unknown, judge by age only
  }
}

export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

function isStale(info: LockInfo, ageMs: number, staleMs: number): boolean {
  if (ageMs > staleMs) return true;
  return typeof info.pid === "number" && info.host === os.hostname() && !isProcessAlive(info.pid);
}

async function tryCreate(lockPath: string, info: Required<LockInfo>): Promise<boolean> {
  let handle;
  try {
    handle = await open(lockPath, "wx");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw err;
  }
  try {
    await handle.writeFile(JSON.stringify(info));
  } finally {
    await handle.close();
  }
  return true;
}

/** Removes the lock at lockPath if it is still the one observed as stale. */
async function breakStale(lockPath: string, observed: LockInfo, observedMtimeMs: number): Promise<void> {
  const grave = `${lockPath}.stale-${process.pid}-${randomUUID()}`;
  try {
    await rename(lockPath, grave);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return; // released or broken by someone else
    throw err;
  }
  const captured = await readInfo(grave);
  const capturedMtime = await stat(grave).then((s) => s.mtimeMs, () => -1);
  const same = observed.token ? captured?.token === observed.token : capturedMtime === observedMtimeMs;
  if (!same) {
    // We grabbed a lock created after our check: hand it back unless the slot is taken again.
    await link(grave, lockPath).catch(() => {});
  }
  await rm(grave, { force: true });
}

export async function acquireLock(dir: string, opts: LockOptions = {}): Promise<HeldLock> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const staleMs = opts.staleMs ?? DEFAULT_STALE_MS;
  const lockPath = path.join(dir, LOCK_FILE);
  const token = randomUUID();
  const info = { token, pid: process.pid, host: os.hostname(), createdAt: new Date().toISOString() };
  const deadline = Date.now() + timeoutMs;

  for (let attempt = 0; ; attempt++) {
    if (await tryCreate(lockPath, info)) break;

    const observed = await readInfo(lockPath);
    const st = await stat(lockPath).catch(() => undefined);
    if (observed && st && isStale(observed, Date.now() - st.mtimeMs, staleMs)) {
      await breakStale(lockPath, observed, st.mtimeMs);
      continue;
    }
    if (Date.now() >= deadline) {
      throw new ProfileError("PROFILE_LOCKED", `profile is locked by another writer (${lockPath}); try again`, {
        lock: lockPath,
      });
    }
    const base = Math.min(200, 5 * 2 ** Math.min(attempt, 6));
    await sleep(base + Math.floor(Math.random() * base));
  }

  return {
    path: lockPath,
    token,
    async stillHeld() {
      return (await readInfo(lockPath))?.token === token;
    },
    async release() {
      if ((await readInfo(lockPath))?.token === token) await rm(lockPath, { force: true });
    },
  };
}

export async function withLock<T>(dir: string, fn: (lock: HeldLock) => Promise<T>, opts?: LockOptions): Promise<T> {
  const lock = await acquireLock(dir, opts);
  try {
    return await fn(lock);
  } finally {
    await lock.release();
  }
}
