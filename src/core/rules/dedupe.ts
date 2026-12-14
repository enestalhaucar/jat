import type { RemoteType } from "@/core/job/extracted";
import { parseLocation } from "./location";
import { canonicalUrl, normalizeCompany, normalizeTitle } from "./normalize";

/**
 * Cross-site duplicate key (RULES §5): normalized company + title + city, or "remote" for
 * remote jobs. LinkedIn "Istanbul, Türkiye (Hybrid)" and the company page "İstanbul" share a key.
 */

export interface DedupeInput {
  company: string;
  title: string;
  location?: string | null;
  remoteType?: RemoteType | null;
}

/** City, or "remote", or the country when no city is known, or "" when the location is unknown. */
export function placeKey(location: string | null | undefined, remoteType: RemoteType | null | undefined): string {
  const loc = parseLocation(location);
  const workType = remoteType ?? loc?.workType ?? null;
  if (workType === "remote") return "remote";
  return loc?.city ?? loc?.country?.toLowerCase() ?? "";
}

export function dedupeKey(input: DedupeInput): string {
  return [normalizeCompany(input.company), normalizeTitle(input.title), placeKey(input.location, input.remoteType)].join("|");
}

export interface JobKeyInput extends DedupeInput {
  url: string;
  applyUrl?: string | null;
}

/** The normalized columns of a jobs row (src/io/db/repo/jobs.ts NewJob). */
export interface JobKeys {
  companyNorm: string;
  titleNorm: string;
  locationNorm: string | null;
  dedupeKey: string;
  canonicalUrl: string;
  /** Canonical apply URL; null when absent or not an http(s) URL. */
  applyUrl: string | null;
}

export type JobKeysResult = { ok: true; keys: JobKeys } | { ok: false; reason: "INVALID_URL" };

/** Everything P9a's `job add` stores besides the raw fields. The listing URL must be http(s). */
export function jobKeys(input: JobKeyInput): JobKeysResult {
  const canonical = canonicalUrl(input.url);
  if (canonical === null) return { ok: false, reason: "INVALID_URL" };
  return {
    ok: true,
    keys: {
      companyNorm: normalizeCompany(input.company),
      titleNorm: normalizeTitle(input.title),
      locationNorm: parseLocation(input.location)?.norm ?? null,
      dedupeKey: dedupeKey(input),
      canonicalUrl: canonical,
      applyUrl: input.applyUrl ? canonicalUrl(input.applyUrl) : null,
    },
  };
}
