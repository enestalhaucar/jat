/**
 * The application status machine (RULES §8, §10, §11, §12.3). Every status change — from the agent
 * CLI, mail processing, the run-start sweep or the dashboard — asks `transition()` first and writes
 * only what it returns (repo `recordStatusChange`, optimistic on `from`). Pure: no DB, no IO, no
 * clock; `now` and everything the decision needs from the row arrive as arguments.
 *
 * Graph (ASCII ids; Turkish labels in status-values.ts):
 *
 *   found ─scored→ scored(auto) | queued(queue) | skipped(skip)
 *   scored(auto) / queued(user-approved) / dry ─about_to_submit→ applying ─submitted→ applied
 *                                              ─dry_prepared→ dry          (dry runs only)
 *   scored / queued(approved) / dry ─stop→ blocked | queued                (RULES §10 decides which)
 *   applying ─stop→ blocked(UNCERTAIN_SUBMIT | AWAITING_CODE)              (the submit was pressed)
 *   applying ─stop, submitRejected→ blocked | queued                       (the site refused the form)
 *   applying ─submit_interrupted (run start)→ blocked(UNCERTAIN_SUBMIT)
 *   scored / dry / queued ─recheck→ queued                                 (checked again: the owner must decide)
 *   scored / dry ─recheck→ skipped                                         (the settings changed: a filter fails now)
 *   scored(auto) / dry(auto) ─agent_skip→ skipped                          (the page contradicts the extraction)
 *   blocked ─resolve_block→ scored (retry, auto) | queued | applied | skipped
 *   blocked / queued ─applied_by_owner→ applied                            (the owner applied by hand)
 *   found / scored / queued / skipped ─applied_elsewhere→ applied          (the site shows it as applied to)
 *   applied → seen → interview → offer | rejected;  applied/seen ─30 days→ silent
 *   any non-terminal ─mark_suspicious→ suspicious
 *
 * Where `applying` is entered (RULES §8, plan P11): the agent sends `about_to_submit` immediately
 * before it presses the site's submit button, never earlier. Filling the form happens while the row
 * is still scored / queued / dry, so a form that stops on a question or a CAPTCHA goes there →
 * blocked/queued without ever touching `applying`. The daily quota counts entries into `applying`
 * (repo countApplicationsToday), so only real submit attempts consume it, and a run that dies
 * between the click and `submitted` leaves `applying` behind for `onRunStart` to flag.
 *
 * A pressed submit stays pressed (RULES §8): whatever stops the agent after `about_to_submit`, the
 * application may have reached the company. Only two things say otherwise: the agent saw the site
 * refuse the form (`stop` with `submitRejected`, stored on the status event) or the owner decided.
 * ctx.submitAttempt carries that history, so no later event of the agent can lead back to a submit.
 * ctx.queuedBefore does the same for the queue: what waited for an approval once always needs one.
 *
 * Terminal statuses (TERMINAL_STATUSES): skipped, suspicious, rejected, offer. No agent, mail or
 * system event leaves them; only the owner's dashboard corrections (`user_set`, and `mark_suspicious`
 * by the user) can. Mail arriving for them is a no-op with a note.
 *  - skipped: the rules engine or the owner decided not to apply; reviving it automatically would
 *    loop against the same rules. The owner can move it back to queued. One event of the agent does
 *    leave it, `applied_elsewhere`: it revives nothing, it makes the job count as sent.
 *  - suspicious: RULES §10 — never applied to; only the owner can clear it.
 *  - rejected: the outcome; the job is blacklisted (§5). Later mails are noise or misfiled.
 *  - offer: the end of the pipeline; what happens next is the owner's call, not a mail parser's.
 * `silent` is NOT terminal: RULES §11 says a later mail still moves it.
 */
import {
  APPLICATION_STATUSES,
  APPLIED_BY_OWNER,
  APPLIED_ELSEWHERE,
  isOwnerOnlyReason,
  UNCERTAIN_SUBMIT,
  type Actor,
  type AgentSkipReason,
  type ApplicationStatus,
  type Decision,
  type MailClass,
  type Mode,
  type RecheckReason,
  type SkipReason,
  type StatusReason,
  type StopReason,
  type SuspiciousReason,
} from "@/core/status-values";

export {
  STATUS_REASONS,
  STATUS_REASON_LABELS,
  STOP_REASONS,
  STOP_REASON_BLOCKED_TYPE,
  SKIP_REASONS,
  SUSPICIOUS_REASONS,
  UNCERTAIN_SUBMIT,
  type SkipReason,
  type StatusReason,
  type StopReason,
  type SuspiciousReason,
} from "@/core/status-values";

// ---------------------------------------------------------------------------------------------
// Status groups

export const TERMINAL_STATUSES = ["skipped", "suspicious", "rejected", "offer"] as const satisfies readonly ApplicationStatus[];
export type TerminalStatus = (typeof TERMINAL_STATUSES)[number];

export function isTerminal(status: ApplicationStatus): status is TerminalStatus {
  return (TERMINAL_STATUSES as readonly ApplicationStatus[]).includes(status);
}

/** Not submitted yet; the agent may still work on these. */
const PRE_SUBMIT: readonly ApplicationStatus[] = ["found", "scored", "queued", "dry"];
/** Submitted; the company's answer (or the lack of one). */
const OUTCOMES: readonly ApplicationStatus[] = ["applied", "seen", "interview", "offer", "rejected", "silent"];
/** Statuses only the machine sets; the dashboard cannot pick them (`NOT_USER_SETTABLE`). */
const MACHINE_ONLY: readonly ApplicationStatus[] = ["found", "scored", "dry", "applying", "blocked"];

// ---------------------------------------------------------------------------------------------
// Events

/** Days without movement after which `applied` / `seen` become `silent` (RULES §11). */
export const SILENT_AFTER_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * An actor-tagged event. The actor types below are also enforced at runtime (dashboard input is
 * untyped), returning `ACTOR_NOT_ALLOWED`.
 */
export type TransitionEvent =
  /** Rules engine result for a `found` job (P6/P9a `eval save`). */
  | { actor: "agent" | "system"; kind: "scored"; decision: Decision }
  /** A RULES §10 stop condition met while working on the application. */
  | {
      actor: "agent";
      kind: "stop";
      reason: StopReason;
      /**
       * From `applying` only: the form is still open and says which field it refuses, so nothing was
       * sent. Without it a stop from `applying` is an uncertain submit.
       */
      submitRejected?: boolean;
    }
  /** The posting is closed, a duplicate, or now blacklisted. */
  | { actor: "agent"; kind: "skip"; reason: SkipReason }
  /**
   * The agent's own judgement on the application page: it contradicts the extraction, or the job is
   * closed. Only for auto-decided work before the submit; what came from the queue is the owner's.
   */
  | { actor: "agent"; kind: "agent_skip"; reason: AgentSkipReason }
  /** The row was about to be worked on, and what is known now says the owner must decide first. */
  | { actor: "system"; kind: "recheck"; reason: RecheckReason; to?: "queued" }
  /** The rules engine, run again with the current settings, would skip this automatic work now. */
  | { actor: "system"; kind: "recheck"; reason: "CRITERIA_CHANGED"; to: "queued" | "skipped" }
  /** RULES §10 scam signals; allowed from every non-terminal status. */
  | { actor: "agent" | "user"; kind: "mark_suspicious"; reason: SuspiciousReason }
  /** Dry run (`--dry`): everything is prepared and filled; submit is NOT pressed (RULES §8). */
  | { actor: "agent"; kind: "dry_prepared" }
  /**
   * Real run: sent immediately before pressing submit, never earlier. Entering `applying` is
   * what consumes daily quota.
   */
  | { actor: "agent"; kind: "about_to_submit" }
  /** The site confirmed the submission (`app submitted`). */
  | { actor: "agent"; kind: "submitted" }
  /** `run start` found a row left in `applying` by an interrupted run (see onRunStart). */
  | { actor: "system"; kind: "submit_interrupted" }
  /** Ends a `blocked` row (RULES §11): `/jat-answer` (agent, on the owner's chat answer) or the dashboard. */
  | {
      actor: "agent" | "user";
      kind: "resolve_block";
      /**
       * `retry`: the cause is fixed (RULES §7, e.g. the missing answer is now in answers.yaml);
       * → `scored` when the job is still automatic work (isAutomatic), else `queued`.
       * Never for OWNER_ONLY_REASONS or an open submit attempt.
       */
      to: "retry" | "queued" | "applied" | "skipped";
    }
  /** The owner applied on the site themselves to a job the agent could not or may not send. */
  | { actor: "user"; kind: "applied_by_owner" }
  /**
   * The site displays the job as already applied to, and JAT never worked on its form. It only ever
   * takes work away: from `applied` no event of the agent leads back to a submit.
   */
  | { actor: "agent"; kind: "applied_elsewhere" }
  /** A manual change on the dashboard. */
  | { actor: "user"; kind: "user_set"; status: ApplicationStatus }
  /** A classified mail matched to this application (RULES §12.3). */
  | { actor: "mail"; kind: "mail"; mailClass: MailClass }
  /** The silent sweep at run start and mail sync (RULES §11). */
  | { actor: "system"; kind: "sweep_silent"; now: Date };

export type TransitionEventKind = TransitionEvent["kind"];

const EVENT_ACTORS: Record<TransitionEventKind, readonly Actor[]> = {
  scored: ["agent", "system"],
  stop: ["agent"],
  skip: ["agent"],
  agent_skip: ["agent"],
  recheck: ["system"],
  mark_suspicious: ["agent", "user"],
  dry_prepared: ["agent"],
  about_to_submit: ["agent"],
  submitted: ["agent"],
  submit_interrupted: ["system"],
  resolve_block: ["agent", "user"],
  applied_by_owner: ["user"],
  applied_elsewhere: ["agent"],
  user_set: ["user"],
  mail: ["mail"],
  sweep_silent: ["system"],
};

/**
 * What the history says about the submit button:
 *  - "open": it was pressed and nobody knows the application was not sent;
 *  - "requeued": it was pressed, then the owner put the job back into the queue;
 *  - null: never pressed, or the site refused the form every time.
 * A refusal takes back only the press it answers: an earlier one may still have gone through.
 */
export type SubmitAttempt = "open" | "requeued" | null;

/** The parts of a stored status event the history questions below read. */
export interface PastEvent {
  toStatus: ApplicationStatus;
  by: Actor;
  submitRejected: boolean;
}

/** Reads SubmitAttempt from the status history, oldest event first. */
export function submitAttemptOf(events: readonly PastEvent[]): SubmitAttempt {
  let attempt: SubmitAttempt = null;
  let beforePress: SubmitAttempt = null;
  for (const e of events) {
    if (e.toStatus === "applying") {
      beforePress = attempt;
      attempt = "open";
    } else if (e.submitRejected) attempt = beforePress;
    else if (attempt === "open" && e.toStatus === "queued" && e.by === "user") attempt = "requeued";
  }
  return attempt;
}

/** The last press of the submit button that the site did not visibly refuse. */
export function lastSubmitOf<E extends PastEvent>(events: readonly E[]): E | undefined {
  const presses: E[] = [];
  for (const e of events) {
    if (e.toStatus === "applying") presses.push(e);
    else if (e.submitRejected) presses.pop();
  }
  return presses.at(-1);
}

/** Whether the job ever waited for the owner's approval; from then on only an approval sends it. */
export function wasQueued(events: readonly PastEvent[]): boolean {
  return events.some((e) => e.toStatus === "queued");
}

/** What the caller knows about the row besides its status. Only the fields an event needs are read. */
export interface TransitionContext {
  /** Decision of the latest evaluation. Needed to work on `scored` and `dry` rows. */
  decision?: Decision;
  /** `applications.queue_approved_by`; only the dashboard sets it, only to 'user' (RULES §8). */
  queueApprovedBy?: "user" | null;
  /** Mode of the current run. `about_to_submit` needs 'real', `dry_prepared` needs 'dry'. */
  mode?: Mode;
  /** `applications.status_reason` of the current status (e.g. UNCERTAIN_SUBMIT). */
  statusReason?: string | null;
  /** Whether a submit was pressed before (submitAttemptOf). Missing means never. */
  submitAttempt?: SubmitAttempt;
  /** Whether JAT ever pressed submit, a visibly refused press included. Missing means never. */
  pressedBefore?: boolean;
  /** Whether it is recorded that the application was sent without JAT (isSentOutsideJat). Missing means no. */
  sentOutsideJat?: boolean;
  /** Whether the row was ever in `queued` (wasQueued). Missing means never. */
  queuedBefore?: boolean;
  /** Last movement of the application (last status change or matched mail). For `sweep_silent`. */
  lastMovementAt?: Date;
}

// ---------------------------------------------------------------------------------------------
// Results

/** Notes the caller appends to the application (dashboard shows TRANSITION_NOTE_LABELS). */
export const TRANSITION_NOTES = [
  "RECEIPT_CONFIRMED",
  "ASSESSMENT_INVITE",
  "MAIL_BACKWARD_IGNORED",
  "MAIL_AFTER_FINAL_IGNORED",
  "MAIL_UNEXPECTED_IGNORED",
] as const;
export type TransitionNote = (typeof TRANSITION_NOTES)[number];

export const TRANSITION_NOTE_LABELS: Record<TransitionNote, string> = {
  RECEIPT_CONFIRMED: "başvurunun alındığı e-postayla onaylandı",
  ASSESSMENT_INVITE: "test / ödev daveti geldi",
  MAIL_BACKWARD_IGNORED: "e-posta durumu geri götürecekti, uygulanmadı",
  MAIL_AFTER_FINAL_IGNORED: "sonuçlanmış başvuru için e-posta geldi, durum değişmedi",
  MAIL_UNEXPECTED_IGNORED: "bu durumdaki başvuru için beklenmeyen e-posta, durum değişmedi",
};

export const TRANSITION_ERROR_CODES = [
  "ACTOR_NOT_ALLOWED",
  "ILLEGAL_TRANSITION",
  "FINAL_STATUS",
  "ALREADY_SCORED",
  "ALREADY_APPLIED",
  "NOT_APPLYING",
  "NOT_BLOCKED",
  "QUEUE_NOT_APPROVED",
  "NOT_AUTO_DECISION",
  "DECISION_REQUIRED",
  "REAL_RUN_REQUIRED",
  "DRY_RUN_REQUIRED",
  "USER_DECISION_REQUIRED",
  "NOT_USER_SETTABLE",
  "LAST_MOVEMENT_REQUIRED",
] as const;
export type TransitionErrorCode = (typeof TRANSITION_ERROR_CODES)[number];

export const TRANSITION_ERROR_LABELS: Record<TransitionErrorCode, string> = {
  ACTOR_NOT_ALLOWED: "bu değişikliği bu kaynak yapamaz",
  ILLEGAL_TRANSITION: "bu durumdan bu duruma geçilemez",
  FINAL_STATUS: "başvuru sonuçlanmış; yalnızca profil sahibi değiştirebilir",
  ALREADY_SCORED: "ilan zaten puanlanmış",
  ALREADY_APPLIED: "bu ilana zaten başvuruldu",
  NOT_APPLYING: "başvuru gönderilmek üzere değil",
  NOT_BLOCKED: "başvuru takılı değil",
  QUEUE_NOT_APPROVED: "kuyruktaki ilan profil sahibi tarafından onaylanmadı",
  NOT_AUTO_DECISION: "ilan otomatik başvuru eşiğini geçmedi",
  DECISION_REQUIRED: "değerlendirme kararı bilinmiyor",
  REAL_RUN_REQUIRED: "gönderim yalnızca gerçek çalıştırmada yapılır",
  DRY_RUN_REQUIRED: "deneme durumu yalnızca deneme çalıştırmasında verilir",
  USER_DECISION_REQUIRED: "bu kararı yalnızca profil sahibi verebilir",
  NOT_USER_SETTABLE: "bu durum elle verilemez",
  LAST_MOVEMENT_REQUIRED: "son hareket tarihi bilinmiyor",
};

/** The status changes; write `to` with `statusReason` (null clears it). */
export interface TransitionMove {
  ok: true;
  noop: false;
  to: ApplicationStatus;
  statusReason: StatusReason | null;
  note?: TransitionNote;
  /** Caller must add the job to the job blacklist (RULES §5, §12.3); safe to repeat. */
  blacklistJob?: true;
  /** Store on the status event: the site refused the form, the submit did not happen. */
  submitRejected?: true;
}

/** Nothing to write to the status; append `note` if present, honour `blacklistJob` if present. */
export interface TransitionNoop {
  ok: true;
  noop: true;
  note?: TransitionNote;
  blacklistJob?: true;
}

export interface TransitionRefusal {
  ok: false;
  code: TransitionErrorCode;
}

export type TransitionResult = TransitionMove | TransitionNoop | TransitionRefusal;

function move(
  to: ApplicationStatus,
  statusReason: StatusReason | null = null,
  extra: { note?: TransitionNote; blacklistJob?: boolean; submitRejected?: boolean } = {},
): TransitionMove {
  const r: TransitionMove = { ok: true, noop: false, to, statusReason };
  if (extra.note) r.note = extra.note;
  if (extra.blacklistJob) r.blacklistJob = true;
  if (extra.submitRejected) r.submitRejected = true;
  return r;
}

function noop(note?: TransitionNote, blacklistJob = false): TransitionNoop {
  const r: TransitionNoop = { ok: true, noop: true };
  if (note) r.note = note;
  if (blacklistJob) r.blacklistJob = true;
  return r;
}

function fail(code: TransitionErrorCode): TransitionRefusal {
  return { ok: false, code };
}

// ---------------------------------------------------------------------------------------------
// Rules

const DECISION_TARGET: Record<Decision, ApplicationStatus> = {
  auto: "scored",
  queue: "queued",
  skip: "skipped",
};

/**
 * RULES §10: these stop conditions put the posting back in the queue (CAPTCHA per §9, online
 * test, unsupported salary currency); the rest leave it `blocked` until resolved.
 */
const STOP_TARGET: Record<StopReason, "blocked" | "queued"> = {
  QUESTION_NOT_IN_BANK: "blocked",
  LOGIN_REQUIRED: "blocked",
  ACCOUNT_REQUIRED: "blocked",
  CV_BUILD_FAILED: "blocked",
  CAPTCHA: "queued",
  ASSESSMENT: "queued",
  SALARY_CURRENCY: "queued",
  AWAITING_CODE: "blocked",
  OTHER_STOP: "blocked",
};

/** RULES §12.3. null → the status does not change. */
const MAIL_TARGET: Record<MailClass, ApplicationStatus | null> = {
  received: "applied",
  rejected: "rejected",
  interview: "interview",
  assessment: "interview",
  offer: "offer",
  verification: null,
  other: null,
};

const MAIL_NOTE: Partial<Record<MailClass, TransitionNote>> = {
  received: "RECEIPT_CONFIRMED",
  assessment: "ASSESSMENT_INVITE",
};

/**
 * Progress order for mail. A mail whose target ranks below the current status is "backward"
 * (RULES §11). `silent`, `applying` and an uncertain `blocked` rank 0: any answer moves them.
 * `rejected` outranks everything: a rejection can end any submitted application.
 */
const PROGRESS_RANK: Partial<Record<ApplicationStatus, number>> = {
  applying: 0,
  blocked: 0,
  silent: 0,
  applied: 1,
  seen: 2,
  interview: 3,
  offer: 4,
  rejected: 5,
};

/** Statuses the owner may set from each status on the dashboard (`user_set`). */
function userMayMove(from: ApplicationStatus, to: ApplicationStatus): boolean {
  switch (to) {
    case "suspicious":
    case "applied": // "I applied myself" / "count it as applied" — the owner knows the outside world
      return true;
    case "skipped":
      return PRE_SUBMIT.includes(from) || from === "blocked" || from === "suspicious";
    case "queued":
      return ["scored", "dry", "blocked", "skipped", "suspicious"].includes(from);
    default: // seen, interview, offer, rejected, silent: corrections among submitted applications
      return from === "applying" || from === "blocked" || OUTCOMES.includes(from);
  }
}

export function isSilentDue(lastMovementAt: Date, now: Date): boolean {
  return now.getTime() - lastMovementAt.getTime() >= SILENT_AFTER_DAYS * DAY_MS;
}

/** A block only the owner or a mail settles: the submit was pressed and not visibly refused. */
export function needsOwnerDecision(ctx: Pick<TransitionContext, "statusReason" | "submitAttempt">): boolean {
  return isOwnerOnlyReason(ctx.statusReason) || ctx.submitAttempt === "open";
}

/**
 * May this job be sent on the start command alone (RULES §8)? Not once a submit was pressed or the
 * job was in the queue, for whatever reason: an approval covers one submit and ends at any stop, so
 * the next one needs a new approval.
 */
function isAutomatic(ctx: TransitionContext): boolean {
  return ctx.decision === "auto" && !ctx.submitAttempt && !ctx.queuedBefore;
}

/**
 * May the agent work on (fill, dry-run or submit) a row in `current`? null = yes.
 * scored needs to be automatic work; queued needs the owner's approval; dry needs either, so a dry
 * run never launders an unapproved queue item into a real submit.
 */
function workGate(current: ApplicationStatus, ctx: TransitionContext): TransitionRefusal | null {
  if (isTerminal(current)) return fail("FINAL_STATUS");
  if (OUTCOMES.includes(current)) return fail("ALREADY_APPLIED");
  const approved = ctx.queueApprovedBy === "user";
  switch (current) {
    case "scored":
      if (ctx.submitAttempt || ctx.queuedBefore) return fail("USER_DECISION_REQUIRED");
      if (ctx.decision === undefined) return fail("DECISION_REQUIRED");
      return isAutomatic(ctx) ? null : fail("NOT_AUTO_DECISION");
    case "queued":
      return approved ? null : fail("QUEUE_NOT_APPROVED");
    case "dry":
      if (approved || isAutomatic(ctx)) return null;
      return ctx.decision === undefined ? fail("DECISION_REQUIRED") : fail("QUEUE_NOT_APPROVED");
    default: // found (not scored yet), applying (already submitting), blocked (resolve first)
      return fail("ILLEGAL_TRANSITION");
  }
}

/**
 * Decides one status change. Never throws; an illegal change is `{ ok: false, code }` and must be
 * surfaced, not swallowed (plan §1.5). Repeating a transition that already happened is a no-op.
 */
export function transition(
  current: ApplicationStatus,
  event: TransitionEvent,
  ctx: TransitionContext = {},
): TransitionResult {
  const actors = EVENT_ACTORS[event.kind] as readonly Actor[] | undefined;
  if (!actors) return fail("ILLEGAL_TRANSITION");
  if (!actors.includes(event.actor)) return fail("ACTOR_NOT_ALLOWED");

  switch (event.kind) {
    case "scored": {
      const to = DECISION_TARGET[event.decision];
      if (current === to) return noop();
      if (current !== "found") return fail(isTerminal(current) ? "FINAL_STATUS" : "ALREADY_SCORED");
      return move(to, event.decision === "skip" ? "SCORE_SKIP" : null);
    }

    case "stop": {
      const to = STOP_TARGET[event.reason];
      // An approved row that stops again is recorded again, because that is what ends the approval.
      const approvedAgain = current === "queued" && ctx.queueApprovedBy === "user";
      if (current === to && ctx.statusReason === event.reason && !approvedAgain) return noop();
      if (isTerminal(current)) return fail("FINAL_STATUS");
      if (OUTCOMES.includes(current)) return fail("ALREADY_APPLIED");
      if (current === "blocked" && needsOwnerDecision(ctx)) {
        // One more stop changes nothing, and it is too late to say that the form was refused.
        return event.submitRejected ? fail("USER_DECISION_REQUIRED") : noop();
      }
      if (event.submitRejected && current !== "applying") return fail("NOT_APPLYING");
      switch (current) {
        case "applying":
          if (event.submitRejected && !isOwnerOnlyReason(event.reason)) return move(to, event.reason, { submitRejected: true });
          return move("blocked", isOwnerOnlyReason(event.reason) ? event.reason : UNCERTAIN_SUBMIT);
        case "scored":
        case "dry":
          return move(to, event.reason);
        case "queued":
          return ctx.queueApprovedBy === "user" ? move(to, event.reason) : fail("QUEUE_NOT_APPROVED");
        default: // found: not worked on yet; blocked: resolve it first
          return fail("ILLEGAL_TRANSITION");
      }
    }

    case "skip": {
      if (current === "skipped") return noop();
      if (isTerminal(current)) return fail("FINAL_STATUS");
      if (OUTCOMES.includes(current)) return fail("ALREADY_APPLIED");
      if (current === "blocked" && needsOwnerDecision(ctx)) return fail("USER_DECISION_REQUIRED");
      if (PRE_SUBMIT.includes(current) || current === "blocked") return move("skipped", event.reason);
      return fail("ILLEGAL_TRANSITION"); // applying: submit is being pressed
    }

    case "agent_skip": {
      if (current === "skipped") return noop();
      // A dry row the owner approved came through the queue, whatever its score was.
      if (current === "queued" || (current === "dry" && ctx.queueApprovedBy === "user")) return fail("USER_DECISION_REQUIRED");
      return workGate(current, ctx) ?? move("skipped", event.reason);
    }

    case "recheck": {
      if (event.to === "skipped") {
        if (current === "skipped") return noop();
        if (current === "queued") return fail("USER_DECISION_REQUIRED");
        // The evaluation stored with it carries the codes, as for any other rules-engine skip.
        if (current === "scored" || current === "dry") return move("skipped", "SCORE_SKIP");
      }
      if (isTerminal(current)) return fail("FINAL_STATUS");
      if (OUTCOMES.includes(current)) return fail("ALREADY_APPLIED");
      // Approved or waiting for another reason: recorded, so the owner sees the new one and approves again.
      if (current === "queued" && ctx.statusReason === event.reason && ctx.queueApprovedBy !== "user") return noop();
      return ["scored", "dry", "queued"].includes(current) ? move("queued", event.reason) : fail("ILLEGAL_TRANSITION");
    }

    case "mark_suspicious": {
      if (current === "suspicious") return noop();
      if (isTerminal(current) && event.actor !== "user") return fail("FINAL_STATUS");
      return move("suspicious", event.reason);
    }

    case "dry_prepared": {
      if (current === "dry") return noop();
      const refused = workGate(current, ctx);
      if (refused) return refused;
      if (ctx.mode !== "dry") return fail("DRY_RUN_REQUIRED");
      return move("dry");
    }

    case "about_to_submit": {
      if (current === "applying") return noop();
      const refused = workGate(current, ctx);
      if (refused) return refused;
      if (ctx.mode !== "real") return fail("REAL_RUN_REQUIRED");
      return move("applying");
    }

    case "submitted": {
      if (current === "applying") return move("applied");
      if (OUTCOMES.includes(current)) return noop();
      return fail("NOT_APPLYING");
    }

    case "submit_interrupted": {
      if (current === "applying") return move("blocked", UNCERTAIN_SUBMIT);
      if (current === "blocked" && ctx.statusReason === UNCERTAIN_SUBMIT) return noop();
      return fail(isTerminal(current) ? "FINAL_STATUS" : "NOT_APPLYING");
    }

    case "resolve_block": {
      if (current !== "blocked") {
        const repeated = event.to === "retry" ? current === "scored" || current === "queued" : current === event.to;
        return repeated ? noop() : fail("NOT_BLOCKED");
      }
      const ownerOnly = needsOwnerDecision(ctx);
      // RULES §8: an uncertain submit is never retried or settled by the agent.
      if (event.actor !== "user" && (event.to === "applied" || ownerOnly)) {
        return fail("USER_DECISION_REQUIRED");
      }
      if (event.to === "retry") {
        // Even the owner picks queued / applied / skipped explicitly for an uncertain submit.
        if (ownerOnly) return fail("ILLEGAL_TRANSITION");
        if (ctx.decision === undefined) return fail("DECISION_REQUIRED");
        // RULES §7: the cause is fixed (e.g. the answer is in answers.yaml) → retried. Automatic
        // work goes back to scored and the next real run takes it without an approval; anything
        // else goes back to the queue and needs a new one.
        return move(isAutomatic(ctx) ? "scored" : "queued");
      }
      return move(event.to, event.to === "skipped" ? "USER_SKIPPED" : null);
    }

    case "applied_by_owner": {
      if (current === "applied") return noop();
      if (canMarkAppliedByOwner(current)) return move("applied", APPLIED_BY_OWNER);
      if (OUTCOMES.includes(current)) return fail("ALREADY_APPLIED");
      return fail("ILLEGAL_TRANSITION"); // applying: the agent is pressing submit right now
    }

    case "applied_elsewhere": {
      if (OUTCOMES.includes(current)) return ctx.sentOutsideJat ? noop() : fail("ALREADY_APPLIED");
      if (current === "applying") return fail("ILLEGAL_TRANSITION");
      // "Applied" may be what JAT's own click left there: that is the owner's or a mail's to settle.
      if (ctx.submitAttempt || ctx.pressedBefore) return fail("USER_DECISION_REQUIRED");
      if (current === "found" || current === "scored" || current === "queued" || current === "skipped") {
        return move("applied", APPLIED_ELSEWHERE);
      }
      // blocked, dry: JAT filled this form, the owner says who sent it. suspicious: only the owner clears it.
      return fail(current === "suspicious" ? "FINAL_STATUS" : "USER_DECISION_REQUIRED");
    }

    case "user_set": {
      const to = event.status;
      if (current === to) return noop(undefined, to === "rejected");
      if (!(APPLICATION_STATUSES as readonly string[]).includes(to) || MACHINE_ONLY.includes(to)) {
        return fail("NOT_USER_SETTABLE");
      }
      if (!userMayMove(current, to)) return fail("ILLEGAL_TRANSITION");
      return move(to, to === "skipped" ? "USER_SKIPPED" : null, { blacklistJob: to === "rejected" });
    }

    case "mail": {
      const target = MAIL_TARGET[event.mailClass];
      if (target === null || target === undefined) return noop();
      const note = MAIL_NOTE[event.mailClass];
      const blacklistJob = target === "rejected";
      if (current === target) return noop(note, blacklistJob);
      if (current === "rejected" || current === "offer") return noop("MAIL_AFTER_FINAL_IGNORED");
      if (PRE_SUBMIT.includes(current) || current === "skipped" || current === "suspicious") {
        return noop("MAIL_UNEXPECTED_IGNORED");
      }
      if (current === "blocked" && !isOwnerOnlyReason(ctx.statusReason)) return noop("MAIL_UNEXPECTED_IGNORED");
      if ((PROGRESS_RANK[target] ?? 0) < (PROGRESS_RANK[current] ?? 0)) return noop("MAIL_BACKWARD_IGNORED");
      return move(target, null, { note, blacklistJob });
    }

    case "sweep_silent": {
      if (current === "silent") return noop();
      if (current !== "applied" && current !== "seen") {
        return fail(isTerminal(current) ? "FINAL_STATUS" : "ILLEGAL_TRANSITION");
      }
      if (!ctx.lastMovementAt) return fail("LAST_MOVEMENT_REQUIRED");
      return isSilentDue(ctx.lastMovementAt, event.now) ? move("silent", "NO_RESPONSE_30_DAYS") : noop();
    }

    default:
      return fail("ILLEGAL_TRANSITION");
  }
}

// ---------------------------------------------------------------------------------------------
// Batch helpers for `run start` and mail sync

/** A change to hand to repo `recordStatusChange` (from = the status it was decided on). */
export interface PlannedChange<T> {
  row: T;
  from: ApplicationStatus;
  to: ApplicationStatus;
  statusReason: StatusReason | null;
  by: Actor;
}

/**
 * RULES §8: rows a previous run left in `applying` may or may not have been submitted. Each becomes
 * `blocked (UNCERTAIN_SUBMIT)`; the caller must not put them in the run's work list. Rows in other
 * statuses are ignored.
 */
export function onRunStart<T extends { status: ApplicationStatus }>(rows: readonly T[]): PlannedChange<T>[] {
  const out: PlannedChange<T>[] = [];
  for (const row of rows) {
    const r = transition(row.status, { actor: "system", kind: "submit_interrupted" });
    if (r.ok && !r.noop) out.push({ row, from: row.status, to: r.to, statusReason: r.statusReason, by: "system" });
  }
  return out;
}

/** RULES §11: `applied` / `seen` rows without movement for SILENT_AFTER_DAYS become `silent`. */
export function silentSweep<T extends { status: ApplicationStatus; lastMovementAt: Date }>(
  rows: readonly T[],
  now: Date,
): PlannedChange<T>[] {
  const out: PlannedChange<T>[] = [];
  for (const row of rows) {
    if (row.status !== "applied" && row.status !== "seen") continue;
    const r = transition(row.status, { actor: "system", kind: "sweep_silent", now }, { lastMovementAt: row.lastMovementAt });
    if (r.ok && !r.noop) out.push({ row, from: row.status, to: r.to, statusReason: r.statusReason, by: "system" });
  }
  return out;
}

/** Whether the dashboard offers "I applied myself" for a row in `current`. */
export function canMarkAppliedByOwner(current: ApplicationStatus): boolean {
  return current === "blocked" || current === "queued";
}

/** Statuses the dashboard may offer for a row in `current` (P14's status picker). */
export function userTargets(current: ApplicationStatus): ApplicationStatus[] {
  return APPLICATION_STATUSES.filter((status) => {
    const r = transition(current, { actor: "user", kind: "user_set", status });
    return r.ok && !r.noop;
  });
}
