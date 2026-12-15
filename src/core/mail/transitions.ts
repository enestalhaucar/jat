import { isSubmitUnsettled, type MailTarget } from "@/core/mail/prematch";
import { transition, type TransitionMove, type TransitionNote } from "@/core/status";
import type { ApplicationStatus, MailClass } from "@/core/status-values";

/**
 * Mail class → what happens to the matched application (RULES §12.3). The table itself lives in the
 * status machine (src/core/status.ts, event "mail"); this only shapes its answer for the callers.
 */

/** How sure the agent is about class and match. Only `high` moves an application (RULES §12.3). */
export const MAIL_CONFIDENCES = ["high", "low"] as const;
export type MailConfidence = (typeof MAIL_CONFIDENCES)[number];

/** Value stored in emails.confidence (0-1). */
export const CONFIDENCE_VALUE: Record<MailConfidence, number> = { high: 0.9, low: 0.4 };

export interface MailPlan {
  before: ApplicationStatus;
  after: ApplicationStatus;
  /** null: the status stays (no effect, already there, or a backward / late mail). */
  move: TransitionMove | null;
  note: TransitionNote | null;
  /** The job goes to the job blacklist (RULES §5); the company is not blocked. */
  blacklistJob: boolean;
}

/**
 * A row whose submit was pressed is judged as `applying`, wherever a later stop left it: the answer
 * proves the application arrived (RULES §8), so it moves exactly like an interrupted submit.
 */
export function planMail(app: MailTarget, mailClass: MailClass): MailPlan {
  const status = isSubmitUnsettled(app) ? "applying" : app.status;
  const r = transition(status, { actor: "mail", kind: "mail", mailClass }, { statusReason: app.statusReason });
  // The machine answers every mail with a move or a no-op; a refusal would be a bug there.
  if (!r.ok) throw new Error(`mail event refused: ${r.code}`);
  return {
    before: app.status,
    after: r.noop ? app.status : r.to,
    move: r.noop ? null : r,
    note: r.note ?? null,
    blacklistJob: r.blacklistJob === true,
  };
}
