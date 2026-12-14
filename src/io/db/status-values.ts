/**
 * Allowed values of the enumerated TEXT columns in 0002_core.sql, with the Turkish labels the
 * dashboard shows. The database stores the ASCII ids; the lists here and the CHECK constraints
 * in the migration must stay identical (status-values.test.ts inserts every value).
 *
 * Only the values live here. Which transitions are allowed is src/core/status.ts (P5b).
 * Pure constants: safe to import from core/, cli/ and app/.
 */

/** Application statuses, RULES §11. */
export const APPLICATION_STATUSES = [
  "found",
  "scored",
  "skipped",
  "queued",
  "dry",
  "applying",
  "blocked",
  "applied",
  "seen",
  "interview",
  "offer",
  "rejected",
  "silent",
  "suspicious",
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export const APPLICATION_STATUS_LABELS: Record<ApplicationStatus, string> = {
  found: "bulundu",
  scored: "puanlandı",
  skipped: "atlandı",
  queued: "kuyrukta",
  dry: "deneme",
  applying: "başvuruluyor",
  blocked: "takıldı",
  applied: "başvuruldu",
  seen: "görüldü",
  interview: "mülakat",
  offer: "teklif",
  rejected: "red",
  silent: "sessiz",
  suspicious: "şüpheli",
};

/** Run and application mode: a real run or `--dry` (RULES §8). */
export const MODES = ["real", "dry"] as const;
export type Mode = (typeof MODES)[number];

export const MODE_LABELS: Record<Mode, string> = { real: "gerçek", dry: "deneme" };

/** Evaluation outcome of the rules engine (RULES §3.6). */
export const DECISIONS = ["auto", "queue", "skip"] as const;
export type Decision = (typeof DECISIONS)[number];

export const DECISION_LABELS: Record<Decision, string> = {
  auto: "otomatik başvuru",
  queue: "kuyruk",
  skip: "atla",
};

/** Who caused a status change. Queue approval is only ever `user` (RULES §8). */
export const ACTORS = ["agent", "user", "mail", "system"] as const;
export type Actor = (typeof ACTORS)[number];

export const ACTOR_LABELS: Record<Actor, string> = {
  agent: "ajan",
  user: "kullanıcı",
  mail: "e-posta",
  system: "sistem",
};

/** Why an application got stuck (RULES §10). */
export const BLOCKED_TYPES = [
  "question",
  "captcha",
  "login",
  "assessment",
  "account",
  "salary",
  "cv",
  "other",
] as const;
export type BlockedType = (typeof BLOCKED_TYPES)[number];

export const BLOCKED_TYPE_LABELS: Record<BlockedType, string> = {
  question: "bankada olmayan soru",
  captcha: "CAPTCHA",
  login: "giriş gerekiyor",
  assessment: "test / sınav",
  account: "hesap açmak gerekiyor",
  salary: "maaş para birimi",
  cv: "CV derlenemedi",
  other: "diğer",
};

/** Site health events that drive the per-site daily closure (RULES §9). */
export const SITE_EVENT_TYPES = ["captcha", "error", "block", "ok"] as const;
export type SiteEventType = (typeof SITE_EVENT_TYPES)[number];

export const SITE_EVENT_TYPE_LABELS: Record<SiteEventType, string> = {
  captcha: "CAPTCHA",
  error: "hata",
  block: "engel",
  ok: "sorunsuz",
};

/** Mail classes, RULES §12.3. */
export const MAIL_CLASSES = [
  "received",
  "rejected",
  "interview",
  "assessment",
  "offer",
  "verification",
  "other",
] as const;
export type MailClass = (typeof MAIL_CLASSES)[number];

export const MAIL_CLASS_LABELS: Record<MailClass, string> = {
  received: "başvuru alındı",
  rejected: "red",
  interview: "mülakat daveti",
  assessment: "test / ödev",
  offer: "teklif",
  verification: "doğrulama kodu",
  other: "diğer",
};

/** Remote type of a job posting as stored on `jobs.remote_type`. */
export const REMOTE_TYPES = ["remote", "hybrid", "onsite"] as const;
export type RemoteType = (typeof REMOTE_TYPES)[number];

export const REMOTE_TYPE_LABELS: Record<RemoteType, string> = {
  remote: "uzaktan",
  hybrid: "hibrit",
  onsite: "ofiste",
};

export function isApplicationStatus(value: string): value is ApplicationStatus {
  return (APPLICATION_STATUSES as readonly string[]).includes(value);
}
