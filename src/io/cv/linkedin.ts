import { readFileSync } from "node:fs";
import type { Profile } from "@/core/profile/schema";
import { type SearchOnlyReason, searchOnlyReason } from "@/core/sites";
import { sha256Hex } from "@/io/cv/build";
import { CV_TARGETS } from "@/io/cv/issues";
import { activeCvSource, currentBuild, resolveCvFile } from "@/io/cv/master";
import { employerFileName } from "@/io/cv/owner";
import { type Db, kvGet } from "@/io/db/repo";

/**
 * The CV that LinkedIn keeps for "Easy Apply" (RULES §4). Its form takes no file, so the owner
 * uploads the CV there once and says so on the dashboard; JAT remembers the bytes and the name they
 * confirmed. It cannot look into LinkedIn: this is what makes a forgotten re-upload visible.
 */

export const LINKEDIN_CV_KV_KEY = "linkedin_cv";

export interface LinkedinCvRecord {
  /** sha256 (hex) of the PDF the owner says is on LinkedIn. */
  hash: string;
  file_name: string;
  confirmed_at: string;
}

export interface SentCv {
  /** The name the employer sees, and the entry to select on LinkedIn. */
  name: string;
  hash: string;
}

/**
 * The PDF that is sent as it is, under its sending name: what the owner downloads for LinkedIn.
 * null: no CV, or a .tex without a current build. Whether the CV may be sent is checkOwnerCv()'s answer.
 */
export function sentCvFile(db: Db, profile: string, ownerName: string): (SentCv & { path: string }) | null {
  const source = activeCvSource(profile);
  if (source === null || (source === "tex" && !currentBuild(db, profile))) return null;
  const file = resolveCvFile(profile, source === "pdf" ? CV_TARGETS.pdf : "cv.pdf");
  return file && { path: file.path, name: employerFileName(ownerName), hash: sha256Hex(readFileSync(file.path)) };
}

export function confirmedLinkedinCv(db: Db, profile: string): LinkedinCvRecord | null {
  return kvGet<LinkedinCvRecord>(db, profile, LINKEDIN_CV_KV_KEY)?.value ?? null;
}

export type UnconfirmedReason = "CV_NEVER_CONFIRMED" | "CV_CHANGED";

/** null: the owner confirmed exactly this CV under exactly this name. */
export function unconfirmedReason(record: LinkedinCvRecord | null, cv: SentCv | null): UnconfirmedReason | null {
  if (!record) return "CV_NEVER_CONFIRMED";
  return cv && record.hash === cv.hash && record.file_name === cv.name ? null : "CV_CHANGED";
}

export type EasyApplyRefusal =
  | { code: "SITE_SEARCH_ONLY"; reason: SearchOnlyReason }
  | { code: "LINKEDIN_CV_UNCONFIRMED"; reason: UnconfirmedReason };

/** Why no application may be sent on LinkedIn with these settings and this CV; null: it may. */
export function easyApplyRefusal(
  db: Db,
  profile: string,
  settings: Pick<Profile, "name" | "cv" | "linkedin_easy_apply">,
  cv?: SentCv,
): EasyApplyRefusal | null {
  const off = searchOnlyReason("linkedin", settings);
  if (off) return { code: "SITE_SEARCH_ONLY", reason: off };
  const reason = unconfirmedReason(confirmedLinkedinCv(db, profile), cv ?? sentCvFile(db, profile, settings.name));
  return reason && { code: "LINKEDIN_CV_UNCONFIRMED", reason };
}

/** For error messages: what the owner has to do. */
export const REFUSAL_HINTS: Record<EasyApplyRefusal["reason"], string> = {
  EASY_APPLY_OFF: "LinkedIn is only for finding jobs: linkedin_easy_apply.enabled is off (RULES §4)",
  CV_NOT_AS_IS: "LinkedIn Easy Apply needs cv.mode as_is: its form takes no file, so a tailored CV cannot be sent there",
  CV_NEVER_CONFIRMED: "the owner has not confirmed yet that their CV is uploaded to LinkedIn (dashboard, Ayarlar > CV)",
  CV_CHANGED: "the CV changed after the owner confirmed the one on LinkedIn; they upload it there again and confirm (dashboard, Ayarlar > CV)",
};
