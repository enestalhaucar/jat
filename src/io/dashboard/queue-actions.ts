import { appendApplicationNote, getApplication, tx, updateApplication, type Db } from "@/io/db/repo";
import { setStatus, type ActionOutcome } from "@/io/dashboard/application-actions";

/**
 * Queue approval (RULES §8): the only place in the product where a queued job gets approved. The
 * approval is stored as queue_approved_at + queue_approved_by = 'user'; the run only sends approved
 * rows when the owner's start command covers them. Rejecting goes through the state machine
 * (`user_set` skipped), never a direct write.
 */

export const APPROVED_MESSAGE =
  "Onaylandı — bir sonraki /jat-run komutunda '…kuyrukta onayladıklarımı da gönder' yazarsan gönderilir.";

const NOT_QUEUED = "Bu başvuru kuyrukta değil, onay değiştirilemedi.";

function queuedApp(db: Db, profile: string, appId: number) {
  const app = getApplication(db, profile, appId);
  if (!app) return { error: "Başvuru bulunamadı." } as const;
  if (app.status !== "queued") return { error: NOT_QUEUED } as const;
  return { app } as const;
}

export function approveQueued(db: Db, profile: string, appId: number, opts: { now?: Date } = {}): ActionOutcome {
  const found = queuedApp(db, profile, appId);
  if ("error" in found) return { ok: false, error: found.error };
  const now = opts.now ?? new Date();
  updateApplication(db, profile, appId, { queueApproval: { at: now, by: "user" } }, now);
  return { ok: true, message: APPROVED_MESSAGE };
}

export function unapproveQueued(db: Db, profile: string, appId: number, opts: { now?: Date } = {}): ActionOutcome {
  const found = queuedApp(db, profile, appId);
  if ("error" in found) return { ok: false, error: found.error };
  updateApplication(db, profile, appId, { queueApproval: null }, opts.now);
  return { ok: true, message: "Onay geri alındı." };
}

/** "Reddet": skipped by the owner (status reason USER_SKIPPED) with a note. Final for the agent. */
export async function rejectQueued(db: Db, profile: string, appId: number, opts: { now?: Date } = {}): Promise<ActionOutcome> {
  const found = queuedApp(db, profile, appId);
  if ("error" in found) return { ok: false, error: found.error };
  const out = await setStatus(db, profile, appId, "skipped", opts);
  if (!out.ok) return out;
  tx(db, () => {
    appendApplicationNote(db, profile, appId, { text: "Kuyrukta profil sahibi reddetti.", by: "user" }, opts.now);
    // A rejected row keeps no approval that a later revive could inherit.
    if (found.app.queueApprovedAt) updateApplication(db, profile, appId, { queueApproval: null }, opts.now);
  });
  return { ok: true, message: "Reddedildi; ilan atlananlara taşındı." };
}
