/**
 * Allowed values of the enumerated TEXT columns in 0002_core.sql, with the Turkish labels the
 * dashboard shows. The database stores the ASCII ids; the lists here and the CHECK constraints
 * in the migrations (site_events: 0003) must stay identical (src/io/db/schema.test.ts inserts every value).
 *
 * Only the values live here. Which transitions are allowed is src/core/status.ts (P5b).
 * Pure constants: safe to import from core/, io/, cli/ and app/. The old path
 * src/io/db/status-values.ts re-exports this file.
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

/** Site health events that drive the per-site daily closure (RULES §9), as the agent reports them. */
export const AGENT_SITE_EVENT_TYPES = ["captcha", "error", "block", "ok"] as const;
export type AgentSiteEventType = (typeof AGENT_SITE_EVENT_TYPES)[number];

/**
 * `reopened` is the owner's: they solved the CAPTCHA themselves and opened the site again for today.
 * Only the dashboard writes it (src/io/dashboard/site-actions.ts); the CLI refuses it.
 */
export const SITE_EVENT_TYPES = [...AGENT_SITE_EVENT_TYPES, "reopened"] as const;
export type SiteEventType = (typeof SITE_EVENT_TYPES)[number];

export const SITE_EVENT_TYPE_LABELS: Record<SiteEventType, string> = {
  captcha: "CAPTCHA",
  error: "hata",
  block: "engel",
  ok: "sorunsuz",
  reopened: "yeniden açıldı",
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

/**
 * Stop conditions of RULES §10 that the agent reports while working on an application. Whether a
 * stop lands in `blocked` or back in `queued` is decided by src/core/status.ts, not here.
 */
export const STOP_REASONS = [
  "QUESTION_NOT_IN_BANK",
  "LOGIN_REQUIRED",
  "ACCOUNT_REQUIRED",
  "CV_BUILD_FAILED",
  "CAPTCHA",
  "ASSESSMENT",
  "SALARY_CURRENCY",
  "AWAITING_CODE",
  "OTHER_STOP",
] as const;
export type StopReason = (typeof STOP_REASONS)[number];

/** RULES §8: submit was pressed but the run ended before `submitted` was recorded. */
export const UNCERTAIN_SUBMIT = "UNCERTAIN_SUBMIT" as const;

/**
 * Blocks where the submit button was (or may have been) pressed. The agent never retries, re-queues
 * or skips them; the owner decides on the dashboard, or a mail from the company settles them.
 * AWAITING_CODE: the site asks for a code it sent by e-mail before it accepts the application.
 */
export const OWNER_ONLY_REASONS = [UNCERTAIN_SUBMIT, "AWAITING_CODE"] as const;

export function isOwnerOnlyReason(reason: string | null | undefined): boolean {
  return (OWNER_ONLY_REASONS as readonly string[]).includes(reason ?? "");
}

/** Signals that make a posting `suspicious` (RULES §10). */
export const SUSPICIOUS_REASONS = [
  "ID_OR_PAYMENT_REQUESTED",
  "APPLICATION_FEE",
  "OFF_PLATFORM_CONTACT",
  "CV_TO_PERSONAL_EMAIL",
  "OTHER_SUSPICIOUS",
] as const;
export type SuspiciousReason = (typeof SUSPICIOUS_REASONS)[number];

/** Why the agent skips a posting it already scored (RULES §5, §10). */
export const SKIP_REASONS = ["JOB_CLOSED", "DUPLICATE", "BLACKLISTED"] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];

/**
 * Why the agent gives up a posting the rules engine had accepted, before submitting (`app skip`):
 * the application page contradicts what was extracted ("US citizens only"), or the job is closed.
 */
export const AGENT_SKIP_REASONS = ["POSTING_CONTRADICTS", "JOB_CLOSED"] as const;
export type AgentSkipReason = (typeof AGENT_SKIP_REASONS)[number];

/**
 * Why a row that was ready to be sent went back to the owner when it was checked again (`run
 * start`, `app prepare`, `app applying`): the same company and title was sent for another place, or
 * the rules engine no longer decides `auto` with the current settings.
 */
export const RECHECK_REASONS = ["POSSIBLE_DUPLICATE", "CRITERIA_CHANGED"] as const;
export type RecheckReason = (typeof RECHECK_REASONS)[number];

/**
 * The owner applied on the site themselves. The row counts as sent from that moment (duplicates,
 * mail), but JAT pressed nothing, so it uses no daily limit. Only the dashboard sets it.
 */
export const APPLIED_BY_OWNER = "APPLIED_BY_OWNER" as const;

/**
 * The site itself shows the job as already applied to ("Applied", "Başvuruldu") and JAT did not send
 * it: the owner did, usually before JAT. The agent records what the site displays (`job
 * applied-elsewhere`), so it is a reason of its own, told apart from what the owner said.
 */
export const APPLIED_ELSEWHERE = "APPLIED_ELSEWHERE" as const;

/** Reasons of an application that was sent without JAT. */
export function isSentOutsideJat(reason: string | null | undefined): boolean {
  return reason === APPLIED_BY_OWNER || reason === APPLIED_ELSEWHERE;
}

/**
 * Every value src/core/status.ts writes to `applications.status_reason`. The dashboard shows
 * STATUS_REASON_LABELS; the column itself is free TEXT, so this list is the contract.
 */
export const STATUS_REASONS = [
  ...STOP_REASONS,
  UNCERTAIN_SUBMIT,
  ...SUSPICIOUS_REASONS,
  ...SKIP_REASONS,
  "POSTING_CONTRADICTS",
  ...RECHECK_REASONS,
  "SCORE_SKIP",
  "USER_SKIPPED",
  APPLIED_BY_OWNER,
  APPLIED_ELSEWHERE,
  "NO_RESPONSE_30_DAYS",
] as const;
export type StatusReason = (typeof STATUS_REASONS)[number];

export const STATUS_REASON_LABELS: Record<StatusReason, string> = {
  QUESTION_NOT_IN_BANK: "bankada olmayan soru",
  LOGIN_REQUIRED: "giriş gerekiyor",
  ACCOUNT_REQUIRED: "hesap açmak gerekiyor",
  CV_BUILD_FAILED: "CV derlenemedi, sayfa sınırını aştı veya gönderilemiyor",
  CAPTCHA: "CAPTCHA",
  ASSESSMENT: "online test / sınav",
  SALARY_CURRENCY: "maaş desteklenmeyen para biriminde soruldu",
  AWAITING_CODE: "gönderimi tamamlamak için e-postadaki kod gerekiyor",
  OTHER_STOP: "diğer",
  UNCERTAIN_SUBMIT: "gönderim belirsiz",
  ID_OR_PAYMENT_REQUESTED: "kimlik, pasaport, adli sicil veya ödeme istendi",
  APPLICATION_FEE: "başvuru ücreti istendi",
  OFF_PLATFORM_CONTACT: "Telegram / WhatsApp'a yönlendirme",
  CV_TO_PERSONAL_EMAIL: "kişisel e-postaya CV isteniyor",
  OTHER_SUSPICIOUS: "diğer şüpheli işaret",
  JOB_CLOSED: "ilan kapanmış",
  DUPLICATE: "tekrar eden ilan",
  BLACKLISTED: "kara listede",
  POSTING_CONTRADICTS: "başvuru sayfasındaki şart kriterlere uymuyor",
  POSSIBLE_DUPLICATE: "aynı şirkete aynı başlıkla başka bir yer için başvuruldu",
  CRITERIA_CHANGED: "ayarlar değişti, artık otomatik başvurulmuyor",
  SCORE_SKIP: "kriterlere veya puana uymadı",
  USER_SKIPPED: "profil sahibi atladı",
  APPLIED_BY_OWNER: "profil sahibi kendisi başvurdu",
  APPLIED_ELSEWHERE: "JAT'tan önce, kendin başvurmuşsun",
  NO_RESPONSE_30_DAYS: "30 gündür yanıt yok",
};

/** blocked_items.type to record for a stop reason (P5a table, RULES §10). */
export const STOP_REASON_BLOCKED_TYPE: Record<StopReason | typeof UNCERTAIN_SUBMIT, BlockedType> = {
  QUESTION_NOT_IN_BANK: "question",
  LOGIN_REQUIRED: "login",
  ACCOUNT_REQUIRED: "account",
  CV_BUILD_FAILED: "cv",
  CAPTCHA: "captcha",
  ASSESSMENT: "assessment",
  SALARY_CURRENCY: "salary",
  AWAITING_CODE: "other",
  OTHER_STOP: "other",
  UNCERTAIN_SUBMIT: "other",
};

export function isApplicationStatus(value: string): value is ApplicationStatus {
  return (APPLICATION_STATUSES as readonly string[]).includes(value);
}

/** Why a run ended (`jat run end --reason …`, plus `superseded` from `run start --force`). */
export const RUN_END_REASON_LABELS: Record<string, string> = {
  done: "tamamlandı",
  limit: "günlük limit doldu",
  no_jobs: "uygun ilan kalmadı",
  usage_limit: "Claude kullanım limiti",
  user_stop: "profil sahibi durdurdu",
  error: "hata",
  superseded: "yeni çalıştırma başladı",
};

export function runEndReasonLabel(reason: string | null | undefined): string {
  if (!reason) return "—";
  return RUN_END_REASON_LABELS[reason.toLowerCase()] ?? reason;
}
