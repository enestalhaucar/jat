import type { Profile } from "@/core/profile/schema";
import { confirmedLinkedinCv, LINKEDIN_CV_KV_KEY, type LinkedinCvRecord, type SentCv, sentCvFile, unconfirmedReason } from "@/io/cv/linkedin";
import type { CvView } from "@/io/cv/view";
import type { CvNotice } from "@/io/dashboard/cv-actions";
import { type Db, kvSet } from "@/io/db/repo";
import { loadProfile } from "@/io/profile/load";

/**
 * The owner's LinkedIn step (RULES §4): download the CV under its sending name, upload it there,
 * say so here. The only place that stores the confirmation; the CLI has no command for it, so the
 * agent cannot confirm for the owner.
 */

/** `tailored`: Easy Apply is on but cannot work. `no_cv`: no CV that can be sent. */
export type LinkedinCvState = "tailored" | "no_cv" | "never" | "changed" | "confirmed";

export interface LinkedinCvView {
  state: LinkedinCvState;
  /** What to upload; null with `tailored` and `no_cv`. */
  cv: SentCv | null;
  confirmedAt: string | null;
}

function settingsOf(profile: string): Profile | null {
  const loaded = loadProfile(profile);
  return loaded.ok ? loaded.data.profile : null;
}

/** null while Easy Apply is off or the profile cannot be read. */
export function loadLinkedinCvView(db: Db, profile: string, cv: Pick<CvView, "mode" | "state">): LinkedinCvView | null {
  const settings = settingsOf(profile);
  if (!settings?.linkedin_easy_apply.enabled) return null;
  const nothing = { cv: null, confirmedAt: null };
  if (cv.mode !== "as_is") return { ...nothing, state: "tailored" };
  const sent = cv.state === "ready" ? sentCvFile(db, profile, settings.name) : null;
  if (!sent) return { ...nothing, state: "no_cv" };
  const record = confirmedLinkedinCv(db, profile);
  const reason = unconfirmedReason(record, sent);
  return {
    state: reason === null ? "confirmed" : reason === "CV_CHANGED" ? "changed" : "never",
    cv: { name: sent.name, hash: sent.hash },
    confirmedAt: record?.confirmed_at ?? null,
  };
}

/** The CV that is sent, for the download link; null with tailoring or without a CV. */
export function linkedinCvDownload(db: Db, profile: string): { path: string; name: string; contentType: string } | null {
  const settings = settingsOf(profile);
  const file = settings?.cv.mode === "as_is" ? sentCvFile(db, profile, settings.name) : null;
  return file && { path: file.path, name: file.name, contentType: "application/pdf" };
}

/** "LinkedIn'e yükledim". `shown` is what the page offered for download: a CV that changed since is not confirmed. */
export function confirmLinkedinCv(db: Db, profile: string, shown: SentCv, now: Date = new Date()): CvNotice {
  const settings = settingsOf(profile);
  const cv = settings?.cv.mode === "as_is" ? sentCvFile(db, profile, settings.name) : null;
  if (!cv || cv.hash !== shown.hash || cv.name !== shown.name) {
    return { tone: "error", text: "CV bu sayfa açıldıktan sonra değişmiş. Sayfayı yenile, dosyayı yeniden indirip LinkedIn'e yükle." };
  }
  const record: LinkedinCvRecord = { hash: cv.hash, file_name: cv.name, confirmed_at: now.toISOString() };
  kvSet(db, profile, LINKEDIN_CV_KV_KEY, record, now);
  return { tone: "ok", text: `Kaydedildi. Easy Apply'da "${cv.name}" seçilecek.` };
}
