import {
  TRANSITION_ERROR_LABELS,
  UNCERTAIN_SUBMIT,
  transition,
  type TransitionEvent,
} from "@/core/status";
import { APPLICATION_STATUS_LABELS, isApplicationStatus, type ApplicationStatus } from "@/core/status-values";
import {
  StaleWriteError,
  getApplication,
  getJob,
  listBlockedItems,
  recordStatusChange,
  resolveBlockedItem,
  tx,
  type Application,
  type Db,
} from "@/io/db/repo";
import { changeBlacklist } from "@/io/profile/settings-form";

/**
 * Dashboard status changes (RULES §8, §11). The state machine (src/core/status.ts) decides; this
 * file only gathers the row's context, writes what the machine returned (`by = user`) and does the
 * side effect it asks for (job blacklist after a rejection, RULES §5). Errors are Turkish text for
 * the owner; nothing is written when the machine refuses.
 */

export type ActionOutcome = { ok: true; message: string } | { ok: false; error: string };

export const UNCERTAIN_CHOICES = ["applied", "queued", "skipped"] as const;
export type UncertainChoice = (typeof UNCERTAIN_CHOICES)[number];

export const UNCERTAIN_CHOICE_LABELS: Record<UncertainChoice, string> = {
  applied: "Başvuruldu say",
  queued: "Tekrar kuyruğa al",
  skipped: "Atla",
};

export const BLOCKED_STATUS_HINT =
  "Takılan başvurular burada onaylanmaz. Nedenini çözmek için Claude Code'da /jat-answer çalıştır.";

const BLACKLIST_REASON = "red";

function ctxOf(app: Application) {
  return { statusReason: app.statusReason, queueApprovedBy: app.queueApprovedBy, mode: app.mode };
}

function refusal(code: keyof typeof TRANSITION_ERROR_LABELS): ActionOutcome {
  const text = TRANSITION_ERROR_LABELS[code];
  return { ok: false, error: `Durum değiştirilemedi: ${text}.` };
}

async function blacklistRejectedJob(db: Db, profile: string, app: Application): Promise<string | null> {
  const job = getJob(db, profile, app.jobId);
  if (!job) return "İlan bulunamadı, kara listeye eklenemedi.";
  try {
    const outcome = await changeBlacklist(profile, "add", "job", job.url, BLACKLIST_REASON);
    return outcome.ok ? null : `Durum değişti ama ilan kara listeye eklenemedi: ${outcome.error}`;
  } catch {
    return "Durum değişti ama ilan kara listeye eklenemedi.";
  }
}

/** Writes one user-actor event through the state machine; shared by setStatus and the uncertain-submit choices. */
async function applyUserEvent(
  db: Db,
  profile: string,
  appId: number,
  event: TransitionEvent,
  opts: { now?: Date },
  doneMessage: (app: Application) => string,
): Promise<ActionOutcome> {
  const app = getApplication(db, profile, appId);
  if (!app) return { ok: false, error: "Başvuru bulunamadı." };
  const result = transition(app.status, event, ctxOf(app));
  if (!result.ok) return refusal(result.code);

  let current = app;
  if (!result.noop) {
    try {
      tx(db, () => {
        current = recordStatusChange(db, {
          applicationId: app.id,
          profile,
          from: app.status,
          to: result.to,
          statusReason: result.statusReason,
          by: "user",
          now: opts.now,
        }).application;
        // The block is settled: its open items are too.
        if (app.status === "blocked") {
          for (const item of listBlockedItems(db, profile, { applicationId: app.id })) {
            resolveBlockedItem(db, profile, item.id, `Profil sahibi: ${APPLICATION_STATUS_LABELS[result.to]}`, opts.now);
          }
        }
      });
    } catch (err) {
      if (err instanceof StaleWriteError) {
        return { ok: false, error: "Başvuru bu arada değişti. Sayfayı yenile ve tekrar dene." };
      }
      throw err;
    }
  }
  if (result.blacklistJob) {
    const warning = await blacklistRejectedJob(db, profile, app);
    if (warning) return { ok: false, error: warning };
  }
  return { ok: true, message: result.noop ? "Durum zaten böyle." : doneMessage(current) };
}

/**
 * The owner sets a status from the dashboard. `blocked` rows are excluded: they are resolved
 * through resolveUncertainSubmit or `/jat-answer`, never by picking a status here.
 */
export async function setStatus(
  db: Db,
  profile: string,
  appId: number,
  target: string,
  opts: { now?: Date } = {},
): Promise<ActionOutcome> {
  if (!isApplicationStatus(target)) return { ok: false, error: "Geçersiz durum." };
  const app = getApplication(db, profile, appId);
  if (!app) return { ok: false, error: "Başvuru bulunamadı." };
  if (app.status === "blocked") return { ok: false, error: BLOCKED_STATUS_HINT };
  const status: ApplicationStatus = target;
  return applyUserEvent(
    db,
    profile,
    appId,
    { actor: "user", kind: "user_set", status },
    opts,
    () => `Durum "${APPLICATION_STATUS_LABELS[status]}" yapıldı.${status === "rejected" ? " İlan kara listeye eklendi." : ""}`,
  );
}

/** RULES §8: the owner settles a blocked UNCERTAIN_SUBMIT row. Only for that reason. */
export async function resolveUncertainSubmit(
  db: Db,
  profile: string,
  appId: number,
  choice: string,
  opts: { now?: Date } = {},
): Promise<ActionOutcome> {
  if (!(UNCERTAIN_CHOICES as readonly string[]).includes(choice)) return { ok: false, error: "Geçersiz seçim." };
  const app = getApplication(db, profile, appId);
  if (!app) return { ok: false, error: "Başvuru bulunamadı." };
  if (app.status !== "blocked" || app.statusReason !== UNCERTAIN_SUBMIT) {
    return { ok: false, error: "Bu başvuru belirsiz gönderim nedeniyle takılı değil." };
  }
  const to = choice as UncertainChoice;
  return applyUserEvent(db, profile, appId, { actor: "user", kind: "resolve_block", to }, opts, () => `"${UNCERTAIN_CHOICE_LABELS[to]}" uygulandı.`);
}
