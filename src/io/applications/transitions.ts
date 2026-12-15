import {
  needsOwnerDecision,
  onRunStart,
  silentSweep,
  type SubmitAttempt,
  submitAttemptOf,
  transition,
  type TransitionEvent,
  type TransitionResult,
  wasQueued,
} from "@/core/status";
import { isSentOutsideJat, type Mode, STOP_REASON_BLOCKED_TYPE, UNCERTAIN_SUBMIT } from "@/core/status-values";
import {
  type Application,
  applicationsByStatus,
  appendApplicationNote,
  type BlockedItem,
  type Db,
  getApplication,
  insertBlockedItem,
  iso,
  latestEvaluation,
  listBlockedItems,
  listStatusEvents,
  recordStatusChange,
  resolveBlockedItem,
  str,
  tx,
} from "@/io/db/repo";

/**
 * Status changes with their database side: reads what src/core/status.ts needs (latest decision,
 * queue approval, reason, earlier submits and queueing), asks transition() and writes exactly what it
 * returns. Used by the agent CLI and mail; the dashboard decides with checkTransition().
 */

export interface AppliedTransition {
  result: TransitionResult;
  /** The row after the change (unchanged for a no-op or a refusal). */
  application: Application;
}

export function submitAttempt(db: Db, app: Application): SubmitAttempt {
  return submitAttemptOf(listStatusEvents(db, app.profile, app.id));
}

/** RULES §8: a block the owner settles on the dashboard, because the submit was pressed. */
export function isUncertainSubmit(db: Db, app: Application): boolean {
  return app.status === "blocked" && needsOwnerDecision({ statusReason: app.statusReason, submitAttempt: submitAttempt(db, app) });
}

/** Decides without writing. */
export function checkTransition(
  db: Db,
  profile: string,
  app: Application,
  event: TransitionEvent,
  ctx: { mode?: Mode } = {},
): TransitionResult {
  const history = listStatusEvents(db, app.profile, app.id);
  return transition(app.status, event, {
    decision: latestEvaluation(db, profile, app.jobId)?.decision,
    queueApprovedBy: app.queueApprovedBy,
    statusReason: app.statusReason,
    submitAttempt: submitAttemptOf(history),
    pressedBefore: history.some((e) => e.toStatus === "applying"),
    sentOutsideJat: history.some((e) => isSentOutsideJat(e.reason)),
    queuedBefore: wasQueued(history),
    mode: ctx.mode,
  });
}

/**
 * Re-reads the row, decides and writes in one transaction. A refusal writes nothing and is
 * returned. `blacklistJob` (mail, user_set rejected) is the caller's job: it writes a profile file.
 */
export function applyTransition(
  db: Db,
  profile: string,
  applicationId: number,
  event: TransitionEvent,
  ctx: { mode?: Mode; now?: Date; emailId?: number | null } = {},
): AppliedTransition {
  return tx(db, () => {
    const app = getApplication(db, profile, applicationId);
    if (!app) throw new Error(`Application ${applicationId} not found for profile ${profile}`);
    const result = checkTransition(db, profile, app, event, ctx);
    if (!result.ok) return { result, application: app };
    let application = app;
    if (!result.noop) {
      application = recordStatusChange(db, {
        applicationId,
        profile,
        from: app.status,
        to: result.to,
        statusReason: result.statusReason,
        by: event.actor,
        emailId: ctx.emailId ?? null,
        submitRejected: result.submitRejected,
        now: ctx.now,
      }).application;
    }
    if (result.note) application = appendApplicationNote(db, profile, applicationId, { text: result.note, by: event.actor }, ctx.now);
    return { result, application };
  });
}

/** Resolves every open blocked item of an application (it was applied, skipped or decided elsewhere). */
export function closeBlockedItems(db: Db, profile: string, applicationId: number, resolution: string, now?: Date): BlockedItem[] {
  return tx(db, () =>
    listBlockedItems(db, profile, { state: "open", applicationId }).map((item) =>
      resolveBlockedItem(db, profile, item.id, resolution, now),
    ),
  );
}

export const UNCERTAIN_SUBMIT_TEXT =
  "Gönder'e basıldı ama sonuç kaydedilemedi. Başvurunun gidip gitmediğini siteden veya başvuru e-postasından kontrol et.";

/**
 * RULES §8: rows left in `applying` become blocked (UNCERTAIN_SUBMIT) with a blocked item for the
 * owner. Call inside run start's transaction, before building the work list.
 */
export function flagInterruptedSubmits(db: Db, profile: string, now: Date): Application[] {
  return tx(db, () =>
    onRunStart(applicationsByStatus(db, profile, ["applying"])).map((change) => {
      const { application } = recordStatusChange(db, {
        applicationId: change.row.id,
        profile,
        from: change.from,
        to: change.to,
        statusReason: change.statusReason,
        by: change.by,
        now,
      });
      insertBlockedItem(db, {
        profile,
        type: STOP_REASON_BLOCKED_TYPE[UNCERTAIN_SUBMIT],
        applicationId: application.id,
        jobId: application.jobId,
        text: UNCERTAIN_SUBMIT_TEXT,
        now,
      });
      return application;
    }),
  );
}

/** Last status change or matched mail, whichever is later (RULES §11 "30 gün yanıt yoksa"). */
export function lastMovementAt(db: Db, app: Application): Date {
  const row = db
    .prepare(
      `SELECT MAX(at) AS at FROM (
         SELECT created_at AS at FROM status_events WHERE profile = :profile AND application_id = :id
         UNION ALL
         SELECT received_at AS at FROM emails WHERE profile = :profile AND application_id = :id
         UNION ALL
         SELECT :created AS at
       )`,
    )
    .get({ profile: app.profile, id: app.id, created: iso(new Date(app.createdAt)) })!;
  return new Date(str(row, "at"));
}

/** RULES §11: applied / seen without movement for 30 days → silent. Returns the changed rows. */
export function sweepSilent(db: Db, profile: string, now: Date): Application[] {
  return tx(db, () => {
    const rows = applicationsByStatus(db, profile, ["applied", "seen"]).map((app) => ({
      id: app.id,
      status: app.status,
      lastMovementAt: lastMovementAt(db, app),
    }));
    return silentSweep(rows, now).map(
      (change) =>
        recordStatusChange(db, {
          applicationId: change.row.id,
          profile,
          from: change.from,
          to: change.to,
          statusReason: change.statusReason,
          by: change.by,
          now,
        }).application,
    );
  });
}
