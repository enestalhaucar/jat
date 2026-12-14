import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { acquireLock, LOCK_FILE, withLock } from "@/io/profile/lock";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "jat-lock-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const lockPath = () => path.join(dir, LOCK_FILE);

function deadPid(): number {
  const r = spawnSync(process.execPath, ["-e", ""]);
  return r.pid!;
}

describe("profile lock", () => {
  it("creates and removes the lock file", async () => {
    await withLock(dir, async () => {
      expect(existsSync(lockPath())).toBe(true);
    });
    expect(existsSync(lockPath())).toBe(false);
  });

  it("serialises holders", async () => {
    const order: string[] = [];
    await Promise.all(
      ["a", "b", "c"].map((id) =>
        withLock(dir, async () => {
          order.push(`${id}+`);
          await new Promise((r) => setTimeout(r, 15));
          order.push(`${id}-`);
        }),
      ),
    );
    for (let i = 0; i < order.length; i += 2) expect(order[i]!.slice(0, 1)).toBe(order[i + 1]!.slice(0, 1));
  });

  it("recovers a lock older than staleMs", async () => {
    writeFileSync(lockPath(), JSON.stringify({ token: "old", pid: process.pid, host: os.hostname() }));
    const past = new Date(Date.now() - 60_000);
    utimesSync(lockPath(), past, past);
    const lock = await acquireLock(dir, { staleMs: 1_000, timeoutMs: 2_000 });
    expect(await lock.stillHeld()).toBe(true);
    await lock.release();
    expect(readdirSync(dir)).toEqual([]);
  });

  it("recovers a fresh lock left by a dead process on this host", async () => {
    writeFileSync(lockPath(), JSON.stringify({ token: "dead", pid: deadPid(), host: os.hostname() }));
    const lock = await acquireLock(dir, { staleMs: 60_000, timeoutMs: 2_000 });
    expect(await lock.stillHeld()).toBe(true);
    await lock.release();
  });

  it("recovers an old empty (half-written) lock file", async () => {
    writeFileSync(lockPath(), "");
    const past = new Date(Date.now() - 60_000);
    utimesSync(lockPath(), past, past);
    const lock = await acquireLock(dir, { staleMs: 1_000, timeoutMs: 2_000 });
    await lock.release();
  });

  it("times out with PROFILE_LOCKED on a live lock", async () => {
    writeFileSync(lockPath(), JSON.stringify({ token: "live", pid: process.pid, host: os.hostname() }));
    await expect(acquireLock(dir, { staleMs: 60_000, timeoutMs: 150 })).rejects.toMatchObject({ code: "PROFILE_LOCKED" });
    expect(existsSync(lockPath())).toBe(true); // someone else's lock is left alone
  });

  it("does not delete a lock it no longer owns", async () => {
    const lock = await acquireLock(dir);
    writeFileSync(lockPath(), JSON.stringify({ token: "someone-else" }));
    expect(await lock.stillHeld()).toBe(false);
    await lock.release();
    expect(existsSync(lockPath())).toBe(true);
  });
});
