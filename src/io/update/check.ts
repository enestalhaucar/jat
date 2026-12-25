import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { compareVersions, isVersion, newerThan, parseChangelog, type Release } from "@/core/update/changelog";
import { dataDir, jatRoot } from "@/io/paths";

/**
 * Is there a newer JAT? Reads two public files of the official repository, at most every few hours.
 * Nothing about the owner is in the request, nothing is downloaded or changed here, and without a
 * connection JAT simply goes on. JAT_NO_UPDATE_CHECK=1 switches it off.
 */

export const OFFICIAL_REPO = "https://github.com/enestalhaucar/jat.git";
const RAW = "https://raw.githubusercontent.com/enestalhaucar/jat/main";
const TIMEOUT_MS = 4000;
const FRESH_MS = 6 * 60 * 60 * 1000;
/** After a failed check, so that working offline does not wait for the timeout every time. */
const RETRY_MS = 30 * 60 * 1000;
const MAX_CHARS = 200_000;

export interface UpdateStatus {
  available: boolean;
  current: string;
  /** Null: could not be checked (yet). */
  latest: string | null;
  releases: Release[];
  checked_at: string | null;
}

interface Cache {
  latest: string | null;
  releases: Release[];
  /** Of the last answer; null when there never was one. */
  checked_at: string | null;
  tried_at: string;
}

export type FetchText = (url: string) => Promise<string>;

const fetchText: FetchText = async (url) => {
  const res = await fetch(url, { headers: { "User-Agent": "jat-update-check" }, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "error" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.text()).slice(0, MAX_CHARS);
};

export function currentVersion(root: string = jatRoot()): string {
  const { version } = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as { version?: unknown };
  return isVersion(version) ? version : "0.0.0";
}

function cacheFile(): string {
  return path.join(dataDir(), "update-check.json");
}

function readCache(): Cache | null {
  try {
    const c = JSON.parse(readFileSync(cacheFile(), "utf8")) as Cache;
    return (c.latest === null || isVersion(c.latest)) && Array.isArray(c.releases) && !Number.isNaN(Date.parse(c.tried_at)) ? c : null;
  } catch {
    return null;
  }
}

function writeCache(cache: Cache): void {
  try {
    mkdirSync(dataDir(), { recursive: true });
    const tmp = `${cacheFile()}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(cache));
    renameSync(tmp, cacheFile());
  } catch {
    // Only a cache: the next check asks again.
  }
}

export async function checkForUpdate(opts: { force?: boolean; now?: Date; fetcher?: FetchText } = {}): Promise<UpdateStatus> {
  const now = opts.now ?? new Date();
  const get = opts.fetcher ?? fetchText;
  let cache = readCache();
  const age = cache ? now.getTime() - Date.parse(cache.tried_at) : Infinity;
  const fresh = age >= 0 && age < (cache?.checked_at === cache?.tried_at ? FRESH_MS : RETRY_MS);
  const off = (process.env.JAT_NO_UPDATE_CHECK ?? "") !== "";
  if (opts.force || (!fresh && !off)) {
    const at = now.toISOString();
    try {
      const [pkg, changelog] = await Promise.all([get(`${RAW}/package.json`), get(`${RAW}/CHANGELOG.md`)]);
      const { version } = JSON.parse(pkg) as { version?: unknown };
      if (!isVersion(version)) throw new Error("no version");
      cache = { latest: version, releases: parseChangelog(changelog), checked_at: at, tried_at: at };
    } catch {
      cache = { latest: cache?.latest ?? null, releases: cache?.releases ?? [], checked_at: cache?.checked_at ?? null, tried_at: at };
    }
    writeCache(cache);
  }
  // The version on disk is read every time: after an update the notice is gone at once.
  const current = currentVersion();
  const latest = cache?.latest ?? null;
  const available = latest !== null && compareVersions(latest, current) > 0;
  return { available, current, latest, releases: available ? newerThan(cache!.releases, current) : [], checked_at: cache?.checked_at ?? null };
}
