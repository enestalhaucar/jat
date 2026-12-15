import { describe, expect, it } from "vitest";
import {
  AGENT_SKIP_REASONS,
  APPLICATION_STATUSES,
  BLOCKED_TYPES,
  DECISIONS,
  MAIL_CLASSES,
  RECHECK_REASONS,
  SKIP_REASONS,
  STATUS_REASONS,
  STATUS_REASON_LABELS,
  STOP_REASONS,
  STOP_REASON_BLOCKED_TYPE,
  SUSPICIOUS_REASONS,
  isSentOutsideJat,
  type ApplicationStatus,
} from "@/core/status-values";
import {
  TERMINAL_STATUSES,
  TRANSITION_ERROR_CODES,
  TRANSITION_ERROR_LABELS,
  TRANSITION_NOTES,
  TRANSITION_NOTE_LABELS,
  isSilentDue,
  isTerminal,
  lastSubmitOf,
  onRunStart,
  silentSweep,
  submitAttemptOf,
  transition,
  userTargets,
  wasQueued,
  type TransitionContext,
  type TransitionEvent,
} from "@/core/status";

const NOW = new Date("2026-12-14T09:00:00.000Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000);

// --- Exhaustive enumeration: every event shape × every relevant context ---------------------------

const EVENTS: TransitionEvent[] = [
  ...DECISIONS.flatMap((decision) => [
    { actor: "agent", kind: "scored", decision } as const,
    { actor: "system", kind: "scored", decision } as const,
  ]),
  ...STOP_REASONS.flatMap((reason) => [
    { actor: "agent", kind: "stop", reason } as const,
    { actor: "agent", kind: "stop", reason, submitRejected: true } as const,
  ]),
  ...SKIP_REASONS.map((reason) => ({ actor: "agent", kind: "skip", reason }) as const),
  ...AGENT_SKIP_REASONS.map((reason) => ({ actor: "agent", kind: "agent_skip", reason }) as const),
  ...RECHECK_REASONS.map((reason) => ({ actor: "system", kind: "recheck", reason }) as const),
  { actor: "system", kind: "recheck", reason: "CRITERIA_CHANGED", to: "skipped" },
  ...SUSPICIOUS_REASONS.flatMap((reason) => [
    { actor: "agent", kind: "mark_suspicious", reason } as const,
    { actor: "user", kind: "mark_suspicious", reason } as const,
  ]),
  { actor: "agent", kind: "dry_prepared" },
  { actor: "agent", kind: "about_to_submit" },
  { actor: "agent", kind: "submitted" },
  { actor: "system", kind: "submit_interrupted" },
  ...(["retry", "queued", "applied", "skipped"] as const).flatMap((to) => [
    { actor: "agent", kind: "resolve_block", to } as const,
    { actor: "user", kind: "resolve_block", to } as const,
  ]),
  { actor: "user", kind: "applied_by_owner" },
  { actor: "agent", kind: "applied_elsewhere" },
  ...APPLICATION_STATUSES.map((status) => ({ actor: "user", kind: "user_set", status }) as const),
  ...MAIL_CLASSES.map((mailClass) => ({ actor: "mail", kind: "mail", mailClass }) as const),
  { actor: "system", kind: "sweep_silent", now: NOW },
];

const CONTEXTS: TransitionContext[] = [];
for (const decision of [undefined, ...DECISIONS])
  for (const queueApprovedBy of [null, "user"] as const)
    for (const mode of ["real", "dry"] as const)
      for (const statusReason of [null, "UNCERTAIN_SUBMIT", "AWAITING_CODE", "QUESTION_NOT_IN_BANK", "CAPTCHA"])
        for (const submitAttempt of [null, "open", "requeued"] as const)
          for (const queuedBefore of [false, true])
            for (const lastMovementAt of [daysAgo(10), daysAgo(40)])
              CONTEXTS.push({ decision, queueApprovedBy, mode, statusReason, submitAttempt, queuedBefore, lastMovementAt });

interface Step {
  from: ApplicationStatus;
  event: TransitionEvent;
  ctx: TransitionContext;
  to: ApplicationStatus;
  statusReason: string | null;
  submitRejected: boolean;
}

/** The context the next event finds after the step was recorded (repo recordStatusChange, submitAttemptOf). */
function contextAfter(st: Step): TransitionContext {
  const attempt = submitAttemptOf([
    ...(st.ctx.submitAttempt ? [{ toStatus: "applying" as const, by: "agent" as const, submitRejected: false }] : []),
    ...(st.ctx.submitAttempt === "requeued" ? [{ toStatus: "queued" as const, by: "user" as const, submitRejected: false }] : []),
    { toStatus: st.to, by: st.event.actor, submitRejected: st.submitRejected },
  ]);
  return {
    ...st.ctx,
    statusReason: st.statusReason,
    submitAttempt: attempt,
    pressedBefore: attempt !== null,
    sentOutsideJat: isSentOutsideJat(st.statusReason),
    queuedBefore: st.ctx.queuedBefore || st.to === "queued",
    queueApprovedBy: st.to === "dry" ? st.ctx.queueApprovedBy : null,
  };
}

/** Every (from, event, ctx) that changes the status. */
const STEPS: Step[] = [];
for (const from of APPLICATION_STATUSES)
  for (const event of EVENTS)
    for (const ctx of CONTEXTS) {
      const r = transition(from, event, ctx);
      if (r.ok && !r.noop && r.to !== from) {
        STEPS.push({ from, event, ctx, to: r.to, statusReason: r.statusReason, submitRejected: r.submitRejected === true });
      }
    }

const edgeKey = (s: Step) => `${s.from} -> ${s.to} ${s.event.actor}:${s.event.kind}`;
const EDGES = new Set(STEPS.map(edgeKey));

/** The whole graph, reviewed by hand. A change here is a change of RULES §11. */
const EXPECTED_EDGES = [
  // pipeline
  "found -> scored agent:scored",
  "found -> queued agent:scored",
  "found -> skipped agent:scored",
  "found -> scored system:scored",
  "found -> queued system:scored",
  "found -> skipped system:scored",
  "found -> skipped agent:skip",
  "scored -> dry agent:dry_prepared",
  "scored -> applying agent:about_to_submit",
  "scored -> blocked agent:stop",
  "scored -> queued agent:stop",
  "scored -> skipped agent:skip",
  "scored -> skipped agent:agent_skip",
  "scored -> queued system:recheck",
  "dry -> queued system:recheck",
  "scored -> skipped system:recheck",
  "dry -> skipped system:recheck",
  "queued -> dry agent:dry_prepared",
  "queued -> applying agent:about_to_submit",
  "queued -> blocked agent:stop",
  "queued -> skipped agent:skip",
  "dry -> applying agent:about_to_submit",
  "dry -> blocked agent:stop",
  "dry -> queued agent:stop",
  "dry -> skipped agent:skip",
  "dry -> skipped agent:agent_skip",
  "applying -> applied agent:submitted",
  "applying -> blocked agent:stop",
  "applying -> queued agent:stop",
  "applying -> blocked system:submit_interrupted",
  "blocked -> scored agent:resolve_block",
  "blocked -> scored user:resolve_block",
  "blocked -> queued agent:resolve_block",
  "blocked -> skipped agent:resolve_block",
  "blocked -> skipped agent:skip",
  "blocked -> queued user:resolve_block",
  "blocked -> applied user:resolve_block",
  "blocked -> skipped user:resolve_block",
  // the owner applied by hand
  "blocked -> applied user:applied_by_owner",
  "queued -> applied user:applied_by_owner",
  // the site shows it as applied to, and JAT did not touch its form
  ...(["found", "scored", "queued", "skipped"] as const).map((s) => `${s} -> applied agent:applied_elsewhere`),
  "applied -> silent system:sweep_silent",
  "seen -> silent system:sweep_silent",
  // mail (RULES §12.3)
  "applying -> applied mail:mail",
  "applying -> interview mail:mail",
  "applying -> offer mail:mail",
  "applying -> rejected mail:mail",
  "blocked -> applied mail:mail",
  "blocked -> interview mail:mail",
  "blocked -> offer mail:mail",
  "blocked -> rejected mail:mail",
  "applied -> interview mail:mail",
  "applied -> offer mail:mail",
  "applied -> rejected mail:mail",
  "seen -> interview mail:mail",
  "seen -> offer mail:mail",
  "seen -> rejected mail:mail",
  "interview -> offer mail:mail",
  "interview -> rejected mail:mail",
  "silent -> applied mail:mail",
  "silent -> interview mail:mail",
  "silent -> offer mail:mail",
  "silent -> rejected mail:mail",
  // suspicious from every non-terminal status (agent or user), and from terminal ones by the user
  ...(["found", "scored", "queued", "dry", "applying", "blocked", "applied", "seen", "interview", "silent"] as const).flatMap(
    (s) => [`${s} -> suspicious agent:mark_suspicious`, `${s} -> suspicious user:mark_suspicious`],
  ),
  ...(["skipped", "rejected", "offer"] as const).map((s) => `${s} -> suspicious user:mark_suspicious`),
  // dashboard (user_set)
  ...APPLICATION_STATUSES.filter((s) => s !== "suspicious").map((s) => `${s} -> suspicious user:user_set`),
  ...APPLICATION_STATUSES.filter((s) => s !== "applied").map((s) => `${s} -> applied user:user_set`),
  ...(["found", "scored", "queued", "dry", "blocked", "suspicious"] as const).map((s) => `${s} -> skipped user:user_set`),
  ...(["scored", "dry", "blocked", "skipped", "suspicious"] as const).map((s) => `${s} -> queued user:user_set`),
  ...(["applying", "blocked", "applied", "seen", "interview", "offer", "rejected", "silent"] as const).flatMap((from) =>
    (["seen", "interview", "offer", "rejected", "silent"] as const)
      .filter((to) => to !== from)
      .map((to) => `${from} -> ${to} user:user_set`),
  ),
];

describe("graph", () => {
  it("allows exactly the reviewed transitions", () => {
    expect([...EDGES].sort()).toEqual([...new Set(EXPECTED_EDGES)].sort());
  });

  it("gives every non-terminal status at least one exit", () => {
    for (const s of APPLICATION_STATUSES.filter((x) => !isTerminal(x))) {
      expect(STEPS.some((st) => st.from === s), s).toBe(true);
    }
  });

  it("gives every non-terminal status except the outcome waits an exit that needs no dashboard action", () => {
    // blocked must always be resolvable (RULES §11); interview/applied/seen/silent wait for mail.
    for (const s of APPLICATION_STATUSES.filter((x) => !isTerminal(x))) {
      expect(STEPS.some((st) => st.from === s && st.event.kind !== "user_set"), s).toBe(true);
    }
  });

  it("lets no agent, mail or system event leave a terminal status, except towards `applied` when the site shows it", () => {
    expect(TERMINAL_STATUSES).toEqual(["skipped", "suspicious", "rejected", "offer"]);
    const automatedExits = STEPS.filter((st) => isTerminal(st.from) && st.event.actor !== "user");
    expect([...new Set(automatedExits.map(edgeKey))]).toEqual(["skipped -> applied agent:applied_elsewhere"]);
  });

  it("applied_elsewhere only prevents: from `applied` nothing but the owner leads back to work", () => {
    const work: ApplicationStatus[] = ["found", "scored", "queued", "dry", "applying", "blocked"];
    const reached = new Set<ApplicationStatus>(["applied"]);
    for (const s of reached) for (const st of STEPS) if (st.from === s && st.event.actor !== "user") reached.add(st.to);
    expect([...reached].filter((s) => work.includes(s))).toEqual([]);
  });

  it("reaches every status from found", () => {
    const seen = new Set<ApplicationStatus>(["found"]);
    const todo: ApplicationStatus[] = ["found"];
    while (todo.length) {
      const s = todo.pop()!;
      for (const st of STEPS) {
        if (st.from === s && !seen.has(st.to)) {
          seen.add(st.to);
          todo.push(st.to);
        }
      }
    }
    expect([...seen].sort()).toEqual([...APPLICATION_STATUSES].sort());
  });

  it("is idempotent: repeating any transition from its result is a no-op", () => {
    for (const st of STEPS) {
      const again = transition(st.to, st.event, contextAfter(st));
      expect(again.ok && again.noop, `${edgeKey(st)} repeated`).toBe(true);
    }
  });

  it("only ever writes known reason codes", () => {
    for (const st of STEPS) {
      if (st.statusReason !== null) expect(STATUS_REASONS).toContain(st.statusReason);
    }
  });
});

describe("pipeline", () => {
  const real: TransitionContext = { mode: "real" };

  it("maps evaluation decisions", () => {
    expect(transition("found", { actor: "agent", kind: "scored", decision: "auto" })).toEqual({
      ok: true,
      noop: false,
      to: "scored",
      statusReason: null,
    });
    expect(transition("found", { actor: "agent", kind: "scored", decision: "queue" })).toMatchObject({ to: "queued" });
    expect(transition("found", { actor: "agent", kind: "scored", decision: "skip" })).toMatchObject({
      to: "skipped",
      statusReason: "SCORE_SKIP",
    });
  });

  it("enters applying from an auto-scored row in a real run (the quota-consuming step)", () => {
    expect(transition("scored", { actor: "agent", kind: "about_to_submit" }, { ...real, decision: "auto" })).toMatchObject({
      ok: true,
      to: "applying",
    });
    expect(transition("applying", { actor: "agent", kind: "submitted" })).toMatchObject({ to: "applied" });
  });

  it("refuses applying for a scored row whose decision is not auto or unknown", () => {
    expect(transition("scored", { actor: "agent", kind: "about_to_submit" }, { ...real, decision: "queue" })).toEqual({
      ok: false,
      code: "NOT_AUTO_DECISION",
    });
    expect(transition("scored", { actor: "agent", kind: "about_to_submit" }, real)).toEqual({
      ok: false,
      code: "DECISION_REQUIRED",
    });
  });

  it("stops before applying on a question, so the attempt never touches the quota", () => {
    const r = transition("scored", { actor: "agent", kind: "stop", reason: "QUESTION_NOT_IN_BANK" }, { decision: "auto" });
    expect(r).toMatchObject({ to: "blocked", statusReason: "QUESTION_NOT_IN_BANK" });
  });

  it.each([
    ["QUESTION_NOT_IN_BANK", "blocked"],
    ["LOGIN_REQUIRED", "blocked"],
    ["ACCOUNT_REQUIRED", "blocked"],
    ["CV_BUILD_FAILED", "blocked"],
    ["OTHER_STOP", "blocked"],
    ["CAPTCHA", "queued"],
    ["ASSESSMENT", "queued"],
    ["SALARY_CURRENCY", "queued"],
  ] as const)("routes stop %s to %s (RULES §10)", (reason, to) => {
    expect(transition("scored", { actor: "agent", kind: "stop", reason })).toMatchObject({ to, statusReason: reason });
  });

  it("re-records a stop on an approved queued row with the new reason, keeps it a no-op when repeated", () => {
    const ctx: TransitionContext = { queueApprovedBy: "user" };
    expect(transition("queued", { actor: "agent", kind: "stop", reason: "CAPTCHA" }, ctx)).toMatchObject({
      noop: false,
      to: "queued",
      statusReason: "CAPTCHA",
    });
    // Approved again and stopped by the same thing: recorded again, so the new approval is used up too.
    expect(transition("queued", { actor: "agent", kind: "stop", reason: "CAPTCHA" }, { ...ctx, statusReason: "CAPTCHA" })).toMatchObject({
      noop: false,
      to: "queued",
    });
    expect(transition("queued", { actor: "agent", kind: "stop", reason: "CAPTCHA" }, { statusReason: "CAPTCHA" })).toEqual({
      ok: true,
      noop: true,
    });
  });

  it("skips a closed posting but never an uncertain submit", () => {
    expect(transition("queued", { actor: "agent", kind: "skip", reason: "JOB_CLOSED" })).toMatchObject({
      to: "skipped",
      statusReason: "JOB_CLOSED",
    });
    expect(
      transition("blocked", { actor: "agent", kind: "skip", reason: "JOB_CLOSED" }, { statusReason: "UNCERTAIN_SUBMIT" }),
    ).toEqual({ ok: false, code: "USER_DECISION_REQUIRED" });
  });
});

describe("agent_skip: the application page contradicts the extraction", () => {
  const ev: TransitionEvent = { actor: "agent", kind: "agent_skip", reason: "POSTING_CONTRADICTS" };

  it("skips auto-decided work, before or after a dry run, with the reason", () => {
    for (const from of ["scored", "dry"] as const) {
      expect(transition(from, ev, { decision: "auto" })).toEqual({ ok: true, noop: false, to: "skipped", statusReason: "POSTING_CONTRADICTS" });
    }
    expect(transition("scored", { ...ev, reason: "JOB_CLOSED" }, { decision: "auto" })).toMatchObject({ statusReason: "JOB_CLOSED" });
    expect(transition("skipped", ev)).toEqual({ ok: true, noop: true });
  });

  it("leaves what came from the queue to the owner, approved or not", () => {
    for (const queueApprovedBy of [null, "user"] as const) {
      expect(transition("queued", ev, { queueApprovedBy, decision: "queue" })).toEqual({ ok: false, code: "USER_DECISION_REQUIRED" });
    }
    for (const decision of ["queue", "auto"] as const) {
      expect(transition("dry", ev, { queueApprovedBy: "user", decision })).toEqual({ ok: false, code: "USER_DECISION_REQUIRED" });
    }
    expect(transition("dry", ev, { decision: "queue" })).toEqual({ ok: false, code: "QUEUE_NOT_APPROVED" });
    expect(transition("scored", ev, { decision: "queue" })).toEqual({ ok: false, code: "NOT_AUTO_DECISION" });
  });

  it("is refused from applying on, so a pressed submit is never hidden as a skip", () => {
    const ctx: TransitionContext = { decision: "auto", queueApprovedBy: "user", mode: "real" };
    expect(transition("applying", ev, ctx)).toEqual({ ok: false, code: "ILLEGAL_TRANSITION" });
    expect(transition("blocked", ev, { ...ctx, statusReason: "UNCERTAIN_SUBMIT" })).toEqual({ ok: false, code: "ILLEGAL_TRANSITION" });
    expect(transition("found", ev, ctx)).toEqual({ ok: false, code: "ILLEGAL_TRANSITION" });
    for (const s of ["applied", "seen", "interview", "silent"] as const) expect(transition(s, ev, ctx)).toEqual({ ok: false, code: "ALREADY_APPLIED" });
    for (const s of ["suspicious", "rejected", "offer"] as const) expect(transition(s, ev, ctx)).toEqual({ ok: false, code: "FINAL_STATUS" });
  });
});

describe("applied_elsewhere: the site shows the job as applied to", () => {
  const ev: TransitionEvent = { actor: "agent", kind: "applied_elsewhere" };

  it("records a job JAT did not work on", () => {
    for (const s of ["found", "scored", "queued", "skipped"] as const) {
      expect(transition(s, ev), s).toEqual({ ok: true, noop: false, to: "applied", statusReason: "APPLIED_ELSEWHERE" });
    }
  });

  it.each([
    ["applying", {}, "ILLEGAL_TRANSITION"],
    ["blocked", { statusReason: "UNCERTAIN_SUBMIT" }, "USER_DECISION_REQUIRED"],
    ["blocked", { statusReason: "OTHER_STOP" }, "USER_DECISION_REQUIRED"],
    ["dry", {}, "USER_DECISION_REQUIRED"],
    ["suspicious", {}, "FINAL_STATUS"],
    ["applied", {}, "ALREADY_APPLIED"],
    ["rejected", {}, "ALREADY_APPLIED"],
    // JAT pressed the button once, whatever came of it
    ["queued", { submitAttempt: "requeued" }, "USER_DECISION_REQUIRED"],
    ["scored", { pressedBefore: true }, "USER_DECISION_REQUIRED"],
    ["skipped", { pressedBefore: true }, "USER_DECISION_REQUIRED"],
  ] as [ApplicationStatus, TransitionContext, string][])("%s %j is refused: %s", (from, ctx, code) => {
    expect(transition(from, ev, ctx)).toEqual({ ok: false, code });
  });

  it("is a no-op once it is known, and only the agent sends it", () => {
    for (const s of ["applied", "interview", "rejected", "silent"] as const) {
      expect(transition(s, ev, { sentOutsideJat: true }), s).toEqual({ ok: true, noop: true });
    }
    for (const actor of ["user", "mail", "system"]) {
      expect(transition("found", { ...ev, actor } as unknown as TransitionEvent)).toEqual({ ok: false, code: "ACTOR_NOT_ALLOWED" });
    }
  });
});

describe("queue approval (RULES §8)", () => {
  const ev: TransitionEvent = { actor: "agent", kind: "about_to_submit" };

  it("refuses queued -> applying without the owner's approval", () => {
    expect(transition("queued", ev, { mode: "real" })).toEqual({ ok: false, code: "QUEUE_NOT_APPROVED" });
    expect(transition("queued", ev, { mode: "real", queueApprovedBy: null, decision: "auto" })).toEqual({
      ok: false,
      code: "QUEUE_NOT_APPROVED",
    });
  });

  it("allows queued -> applying once the owner approved it", () => {
    expect(transition("queued", ev, { mode: "real", queueApprovedBy: "user" })).toMatchObject({ to: "applying" });
  });

  it("refuses work on an unapproved queued row (dry-run or stop)", () => {
    expect(transition("queued", { actor: "agent", kind: "dry_prepared" }, { mode: "dry" })).toEqual({
      ok: false,
      code: "QUEUE_NOT_APPROVED",
    });
    expect(transition("queued", { actor: "agent", kind: "stop", reason: "QUESTION_NOT_IN_BANK" })).toEqual({
      ok: false,
      code: "QUEUE_NOT_APPROVED",
    });
  });

  it("has no event through which the agent could approve or bypass the queue", () => {
    const agentIntoApplying = STEPS.filter((s) => s.from === "queued" && s.to === "applying");
    expect(agentIntoApplying.length).toBeGreaterThan(0);
    for (const s of agentIntoApplying) expect(s.ctx.queueApprovedBy).toBe("user");
  });
});

describe("dry mode (RULES §8)", () => {
  it("enters dry only in a dry run, and never applying in one", () => {
    expect(transition("scored", { actor: "agent", kind: "dry_prepared" }, { mode: "dry", decision: "auto" })).toMatchObject({
      to: "dry",
    });
    expect(transition("scored", { actor: "agent", kind: "dry_prepared" }, { mode: "real", decision: "auto" })).toEqual({
      ok: false,
      code: "DRY_RUN_REQUIRED",
    });
    expect(transition("scored", { actor: "agent", kind: "about_to_submit" }, { mode: "dry", decision: "auto" })).toEqual({
      ok: false,
      code: "REAL_RUN_REQUIRED",
    });
  });

  it("is not applied: dry -> applying in a later real run", () => {
    expect(transition("dry", { actor: "agent", kind: "submitted" })).toEqual({ ok: false, code: "NOT_APPLYING" });
    expect(transition("dry", { actor: "agent", kind: "about_to_submit" }, { mode: "real", decision: "auto" })).toMatchObject({
      to: "applying",
    });
  });

  it("does not launder a queue decision: dry -> applying still needs approval", () => {
    expect(transition("dry", { actor: "agent", kind: "about_to_submit" }, { mode: "real", decision: "queue" })).toEqual({
      ok: false,
      code: "QUEUE_NOT_APPROVED",
    });
    expect(
      transition("dry", { actor: "agent", kind: "about_to_submit" }, { mode: "real", decision: "queue", queueApprovedBy: "user" }),
    ).toMatchObject({ to: "applying" });
    expect(transition("dry", { actor: "agent", kind: "about_to_submit" }, { mode: "real" })).toEqual({
      ok: false,
      code: "DECISION_REQUIRED",
    });
  });

  it("repeating a dry run on a dry row is a no-op", () => {
    expect(transition("dry", { actor: "agent", kind: "dry_prepared" }, { mode: "dry" })).toEqual({ ok: true, noop: true });
  });
});

describe("uncertain submit (RULES §8)", () => {
  it("onRunStart blocks every leftover applying row with UNCERTAIN_SUBMIT and ignores the rest", () => {
    const rows = [
      { id: 1, status: "applying" as const },
      { id: 2, status: "queued" as const },
      { id: 3, status: "applying" as const },
      { id: 4, status: "applied" as const },
    ];
    expect(onRunStart(rows)).toEqual([
      { row: rows[0], from: "applying", to: "blocked", statusReason: "UNCERTAIN_SUBMIT", by: "system" },
      { row: rows[2], from: "applying", to: "blocked", statusReason: "UNCERTAIN_SUBMIT", by: "system" },
    ]);
    expect(onRunStart([])).toEqual([]);
  });

  const uncertain: TransitionContext = { statusReason: "UNCERTAIN_SUBMIT", mode: "real", decision: "auto", queueApprovedBy: "user" };

  it("is never retried automatically", () => {
    expect(transition("blocked", { actor: "agent", kind: "about_to_submit" }, uncertain)).toEqual({
      ok: false,
      code: "ILLEGAL_TRANSITION",
    });
    expect(transition("blocked", { actor: "agent", kind: "resolve_block", to: "queued" }, uncertain)).toEqual({
      ok: false,
      code: "USER_DECISION_REQUIRED",
    });
    expect(transition("blocked", { actor: "agent", kind: "submitted" }, uncertain)).toEqual({ ok: false, code: "NOT_APPLYING" });
  });

  it("a received mail settles it as applied", () => {
    expect(transition("blocked", { actor: "mail", kind: "mail", mailClass: "received" }, uncertain)).toEqual({
      ok: true,
      noop: false,
      to: "applied",
      statusReason: null,
      note: "RECEIPT_CONFIRMED",
    });
  });

  it("the owner decides on the dashboard: applied, queued again or skipped", () => {
    for (const to of ["applied", "queued", "skipped"] as const) {
      expect(transition("blocked", { actor: "user", kind: "resolve_block", to }, uncertain)).toMatchObject({ ok: true, to });
    }
  });

  it("a received mail for a block that never submitted is only a note", () => {
    expect(
      transition("blocked", { actor: "mail", kind: "mail", mailClass: "received" }, { statusReason: "QUESTION_NOT_IN_BANK" }),
    ).toEqual({ ok: true, noop: true, note: "MAIL_UNEXPECTED_IGNORED" });
  });
});

describe("a pressed submit stays pressed (RULES §8)", () => {
  const ev = (toStatus: ApplicationStatus, by: "agent" | "user" | "system" = "agent", submitRejected = false) => ({ toStatus, by, submitRejected });

  it("submitAttemptOf reads the history", () => {
    expect(submitAttemptOf([])).toBeNull();
    expect(submitAttemptOf([ev("found"), ev("scored"), ev("blocked")])).toBeNull();
    expect(submitAttemptOf([ev("applying"), ev("blocked", "system")])).toBe("open");
    expect(submitAttemptOf([ev("applying"), ev("blocked", "agent", true)])).toBeNull();
    expect(submitAttemptOf([ev("applying"), ev("blocked", "agent", true), ev("scored"), ev("applying"), ev("blocked")])).toBe("open");
    expect(submitAttemptOf([ev("applying"), ev("queued", "agent")])).toBe("open"); // only the owner re-queues it
    expect(submitAttemptOf([ev("applying"), ev("blocked"), ev("queued", "user")])).toBe("requeued");
    expect(submitAttemptOf([ev("applying"), ev("blocked"), ev("queued", "user"), ev("applying")])).toBe("open");
    // a refusal takes back its own press only
    const refusedLater = [ev("applying"), ev("blocked"), ev("queued", "user"), ev("applying"), ev("blocked", "agent", true)];
    expect(submitAttemptOf(refusedLater)).toBe("requeued");
    expect(submitAttemptOf([...refusedLater, ev("queued"), ev("applying"), ev("blocked", "agent", true)])).toBe("requeued");
    expect(submitAttemptOf([...refusedLater, ev("queued"), ev("applying"), ev("blocked")])).toBe("open");
  });

  it("lastSubmitOf skips the presses the site refused; wasQueued reads any queueing", () => {
    const first = ev("applying");
    const second = ev("applying");
    expect(lastSubmitOf([ev("scored")])).toBeUndefined();
    expect(lastSubmitOf([first, ev("blocked"), ev("queued", "user"), second])).toBe(second);
    expect(lastSubmitOf([first, ev("blocked"), ev("queued", "user"), second, ev("blocked", "agent", true)])).toBe(first);
    expect(lastSubmitOf([first, ev("blocked", "agent", true)])).toBeUndefined();
    expect([wasQueued([ev("found"), ev("scored")]), wasQueued([ev("scored"), ev("queued"), ev("blocked")])]).toEqual([false, true]);
  });

  it("what was in the queue once never becomes automatic work again", () => {
    const queued = STEPS.filter((s) => s.ctx.queuedBefore && s.from !== "found");
    expect(queued.filter((s) => s.to === "scored").map(edgeKey)).toEqual([]);
    for (const s of queued.filter((x) => x.to === "applying" || x.to === "dry")) expect(s.ctx.queueApprovedBy, edgeKey(s)).toBe("user");
  });

  it("no stop from applying leads to the queue or to a block the agent can resolve, unless the form was refused", () => {
    for (const st of STEPS.filter((s) => s.from === "applying" && s.event.kind === "stop")) {
      if (st.submitRejected) continue;
      expect([st.to, ["UNCERTAIN_SUBMIT", "AWAITING_CODE"].includes(st.statusReason!)], edgeKey(st)).toEqual(["blocked", true]);
    }
  });

  it("the agent never leaves a block with an open attempt, and a second submit always needs the owner's approval", () => {
    const byAgent = STEPS.filter((s) => s.event.actor === "agent" && s.event.kind !== "mark_suspicious");
    expect(byAgent.filter((s) => s.from === "blocked" && s.ctx.submitAttempt === "open").map(edgeKey)).toEqual([]);
    const again = byAgent.filter((s) => s.to === "applying" && s.ctx.submitAttempt);
    expect(again.length).toBeGreaterThan(0);
    for (const s of again) expect(s.ctx.queueApprovedBy, edgeKey(s)).toBe("user");
    for (const s of STEPS.filter((x) => x.to === "scored")) expect(s.ctx.submitAttempt && s.from !== "found", edgeKey(s)).toBeFalsy();
  });
});

describe("blocked resolution (RULES §11)", () => {
  const q: TransitionContext = { statusReason: "QUESTION_NOT_IN_BANK" };

  it("lets /jat-answer (agent) re-queue or skip, but only the owner count it as applied", () => {
    expect(transition("blocked", { actor: "agent", kind: "resolve_block", to: "queued" }, q)).toMatchObject({ to: "queued" });
    expect(transition("blocked", { actor: "agent", kind: "resolve_block", to: "skipped" }, q)).toMatchObject({
      to: "skipped",
      statusReason: "USER_SKIPPED",
    });
    expect(transition("blocked", { actor: "agent", kind: "resolve_block", to: "applied" }, q)).toEqual({
      ok: false,
      code: "USER_DECISION_REQUIRED",
    });
  });

  it("retry of an auto item blocked on a question goes back to scored and the next real run may submit it (RULES §7)", () => {
    const auto: TransitionContext = { ...q, decision: "auto" };
    const r = transition("blocked", { actor: "agent", kind: "resolve_block", to: "retry" }, auto);
    expect(r).toEqual({ ok: true, noop: false, to: "scored", statusReason: null });
    expect(transition("scored", { actor: "agent", kind: "about_to_submit" }, { decision: "auto", mode: "real" })).toMatchObject({
      ok: true,
      to: "applying",
    });
    expect(transition("blocked", { actor: "user", kind: "resolve_block", to: "retry" }, auto)).toMatchObject({ to: "scored" });
    expect(transition("scored", { actor: "agent", kind: "resolve_block", to: "retry" }, auto)).toEqual({ ok: true, noop: true });
  });

  it("retry of a queue-decision item goes back to queued and still needs the owner's approval", () => {
    const queue: TransitionContext = { ...q, decision: "queue" };
    expect(transition("blocked", { actor: "agent", kind: "resolve_block", to: "retry" }, queue)).toMatchObject({ to: "queued" });
    expect(transition("queued", { actor: "agent", kind: "about_to_submit" }, { decision: "queue", mode: "real" })).toEqual({
      ok: false,
      code: "QUEUE_NOT_APPROVED",
    });
    expect(transition("blocked", { actor: "agent", kind: "resolve_block", to: "retry" }, q)).toEqual({
      ok: false,
      code: "DECISION_REQUIRED",
    });
  });

  it("retry never applies to an uncertain submit, and the agent cannot resolve one at all", () => {
    const uncertain: TransitionContext = { statusReason: "UNCERTAIN_SUBMIT", decision: "auto" };
    for (const to of ["retry", "queued", "applied", "skipped"] as const) {
      expect(transition("blocked", { actor: "agent", kind: "resolve_block", to }, uncertain), to).toEqual({
        ok: false,
        code: "USER_DECISION_REQUIRED",
      });
    }
    expect(transition("blocked", { actor: "user", kind: "resolve_block", to: "retry" }, uncertain)).toEqual({
      ok: false,
      code: "ILLEGAL_TRANSITION",
    });
  });

  it("refuses resolving a row that is not blocked, but a repeated resolve is a no-op", () => {
    expect(transition("scored", { actor: "user", kind: "resolve_block", to: "queued" })).toEqual({ ok: false, code: "NOT_BLOCKED" });
    expect(transition("queued", { actor: "user", kind: "resolve_block", to: "queued" })).toEqual({ ok: true, noop: true });
  });
});

describe("mail (RULES §12.3)", () => {
  const mail = (mailClass: (typeof MAIL_CLASSES)[number]): TransitionEvent => ({ actor: "mail", kind: "mail", mailClass });

  it.each([
    ["received", "applied", "applied", "RECEIPT_CONFIRMED"],
    ["rejected", "applied", "rejected", undefined],
    ["interview", "applied", "interview", undefined],
    ["assessment", "applied", "interview", "ASSESSMENT_INVITE"],
    ["offer", "interview", "offer", undefined],
  ] as const)("%s mail moves %s to %s", (cls, from, to, note) => {
    const r = transition(from, mail(cls));
    if (from === to) {
      expect(r).toEqual({ ok: true, noop: true, note });
    } else {
      expect(r).toMatchObject({ ok: true, noop: false, to });
      expect(r.ok && r.note).toBe(note ?? undefined);
    }
  });

  it.each(["verification", "other"] as const)("%s mail never changes the status", (cls) => {
    for (const s of APPLICATION_STATUSES) expect(transition(s, mail(cls)), s).toEqual({ ok: true, noop: true });
  });

  it("a backward mail is a note, not an error", () => {
    expect(transition("interview", mail("received"))).toEqual({ ok: true, noop: true, note: "MAIL_BACKWARD_IGNORED" });
    expect(transition("seen", mail("received"))).toEqual({ ok: true, noop: true, note: "MAIL_BACKWARD_IGNORED" });
    expect(transition("offer", mail("interview"))).toEqual({ ok: true, noop: true, note: "MAIL_AFTER_FINAL_IGNORED" });
  });

  it("assessment while in interview keeps the status and adds the test note", () => {
    expect(transition("interview", mail("assessment"))).toEqual({ ok: true, noop: true, note: "ASSESSMENT_INVITE" });
  });

  it("rejected asks the caller to blacklist the job, also when repeated", () => {
    expect(transition("interview", mail("rejected"))).toMatchObject({ to: "rejected", blacklistJob: true });
    expect(transition("rejected", mail("rejected"))).toEqual({ ok: true, noop: true, blacklistJob: true });
    expect(transition("applied", { actor: "user", kind: "user_set", status: "rejected" })).toMatchObject({
      to: "rejected",
      blacklistJob: true,
    });
  });

  it("only rejected sets blacklistJob", () => {
    for (const st of STEPS) {
      const r = transition(st.from, st.event, st.ctx);
      expect(r.ok && "blacklistJob" in r, edgeKey(st)).toBe(st.to === "rejected");
    }
  });

  it("mail for a job never submitted is a note", () => {
    for (const s of ["found", "scored", "queued", "dry", "skipped", "suspicious"] as const) {
      expect(transition(s, mail("interview")), s).toEqual({ ok: true, noop: true, note: "MAIL_UNEXPECTED_IGNORED" });
    }
  });

  it("a later mail still advances a silent application", () => {
    expect(transition("silent", mail("interview"))).toMatchObject({ to: "interview" });
    expect(transition("silent", mail("received"))).toMatchObject({ to: "applied", note: "RECEIPT_CONFIRMED" });
  });
});

describe("silent (RULES §11)", () => {
  const sweep: TransitionEvent = { actor: "system", kind: "sweep_silent", now: NOW };

  it("29 days without movement stays, 31 days goes silent", () => {
    expect(transition("applied", sweep, { lastMovementAt: daysAgo(29) })).toEqual({ ok: true, noop: true });
    expect(transition("applied", sweep, { lastMovementAt: daysAgo(31) })).toEqual({
      ok: true,
      noop: false,
      to: "silent",
      statusReason: "NO_RESPONSE_30_DAYS",
    });
    expect(transition("seen", sweep, { lastMovementAt: daysAgo(31) })).toMatchObject({ to: "silent" });
  });

  it("the boundary is exactly 30 days", () => {
    expect(isSilentDue(daysAgo(30), NOW)).toBe(true);
    expect(isSilentDue(new Date(daysAgo(30).getTime() + 1), NOW)).toBe(false);
  });

  it("needs the last movement and only sweeps applied / seen", () => {
    expect(transition("applied", sweep)).toEqual({ ok: false, code: "LAST_MOVEMENT_REQUIRED" });
    expect(transition("interview", sweep, { lastMovementAt: daysAgo(90) })).toEqual({ ok: false, code: "ILLEGAL_TRANSITION" });
    expect(transition("silent", sweep, { lastMovementAt: daysAgo(90) })).toEqual({ ok: true, noop: true });
  });

  it("silentSweep returns only the due rows", () => {
    const rows = [
      { id: 1, status: "applied" as const, lastMovementAt: daysAgo(31) },
      { id: 2, status: "applied" as const, lastMovementAt: daysAgo(29) },
      { id: 3, status: "seen" as const, lastMovementAt: daysAgo(45) },
      { id: 4, status: "interview" as const, lastMovementAt: daysAgo(45) },
    ];
    expect(silentSweep(rows, NOW).map((c) => [c.row.id, c.from, c.to, c.statusReason, c.by])).toEqual([
      [1, "applied", "silent", "NO_RESPONSE_30_DAYS", "system"],
      [3, "seen", "silent", "NO_RESPONSE_30_DAYS", "system"],
    ]);
  });
});

describe("suspicious (RULES §10, §11)", () => {
  it("is enterable from every non-terminal status", () => {
    for (const s of APPLICATION_STATUSES.filter((x) => !isTerminal(x))) {
      expect(transition(s, { actor: "agent", kind: "mark_suspicious", reason: "APPLICATION_FEE" }), s).toMatchObject({
        to: "suspicious",
        statusReason: "APPLICATION_FEE",
      });
    }
  });

  it("is never applied to", () => {
    expect(transition("suspicious", { actor: "agent", kind: "about_to_submit" }, { mode: "real", decision: "auto" })).toEqual({
      ok: false,
      code: "FINAL_STATUS",
    });
  });
});

describe("illegal transitions", () => {
  it.each([
    ["found", { actor: "agent", kind: "about_to_submit" }, { mode: "real", decision: "auto" }, "ILLEGAL_TRANSITION"],
    ["applied", { actor: "agent", kind: "about_to_submit" }, { mode: "real", decision: "auto" }, "ALREADY_APPLIED"],
    ["interview", { actor: "agent", kind: "dry_prepared" }, { mode: "dry", decision: "auto" }, "ALREADY_APPLIED"],
    ["skipped", { actor: "agent", kind: "about_to_submit" }, { mode: "real", decision: "auto" }, "FINAL_STATUS"],
    ["rejected", { actor: "agent", kind: "mark_suspicious", reason: "OTHER_SUSPICIOUS" }, {}, "FINAL_STATUS"],
    ["scored", { actor: "agent", kind: "scored", decision: "queue" }, {}, "ALREADY_SCORED"],
    ["offer", { actor: "agent", kind: "scored", decision: "auto" }, {}, "FINAL_STATUS"],
    ["queued", { actor: "agent", kind: "submitted" }, {}, "NOT_APPLYING"],
    ["found", { actor: "agent", kind: "stop", reason: "CAPTCHA" }, {}, "ILLEGAL_TRANSITION"],
    ["blocked", { actor: "agent", kind: "stop", reason: "CAPTCHA" }, { statusReason: "QUESTION_NOT_IN_BANK" }, "ILLEGAL_TRANSITION"],
    ["applied", { actor: "agent", kind: "stop", reason: "CAPTCHA" }, {}, "ALREADY_APPLIED"],
    ["applying", { actor: "agent", kind: "skip", reason: "JOB_CLOSED" }, {}, "ILLEGAL_TRANSITION"],
    ["interview", { actor: "agent", kind: "skip", reason: "JOB_CLOSED" }, {}, "ALREADY_APPLIED"],
    ["queued", { actor: "system", kind: "submit_interrupted" }, {}, "NOT_APPLYING"],
    ["applied", { actor: "user", kind: "user_set", status: "applying" }, {}, "NOT_USER_SETTABLE"],
    ["queued", { actor: "user", kind: "user_set", status: "blocked" }, {}, "NOT_USER_SETTABLE"],
    ["queued", { actor: "user", kind: "user_set", status: "dry" }, {}, "NOT_USER_SETTABLE"],
    ["applied", { actor: "user", kind: "user_set", status: "queued" }, {}, "ILLEGAL_TRANSITION"],
    ["interview", { actor: "user", kind: "user_set", status: "skipped" }, {}, "ILLEGAL_TRANSITION"],
    ["scored", { actor: "user", kind: "user_set", status: "interview" }, {}, "ILLEGAL_TRANSITION"],
  ] as [ApplicationStatus, TransitionEvent, TransitionContext, string][])("%s + %j -> %s", (from, event, ctx, code) => {
    expect(transition(from, event, ctx)).toEqual({ ok: false, code });
  });

  it("rejects an actor that may not send the event (untyped dashboard input)", () => {
    const cases = [
      { actor: "user", kind: "about_to_submit" },
      { actor: "agent", kind: "user_set", status: "applied" },
      { actor: "agent", kind: "mail", mailClass: "offer" },
      { actor: "mail", kind: "submitted" },
      { actor: "agent", kind: "submit_interrupted" },
      { actor: "user", kind: "sweep_silent", now: NOW },
    ] as unknown as TransitionEvent[];
    for (const ev of cases) expect(transition("applying", ev), JSON.stringify(ev)).toEqual({ ok: false, code: "ACTOR_NOT_ALLOWED" });
  });

  it("rejects unknown event kinds and statuses", () => {
    expect(transition("found", { actor: "agent", kind: "approve" } as unknown as TransitionEvent)).toEqual({
      ok: false,
      code: "ILLEGAL_TRANSITION",
    });
    expect(
      transition("queued", { actor: "user", kind: "user_set", status: "approved" } as unknown as TransitionEvent),
    ).toEqual({ ok: false, code: "NOT_USER_SETTABLE" });
  });
});

describe("dashboard helpers", () => {
  it("userTargets lists what the status picker may offer", () => {
    expect(userTargets("blocked").sort()).toEqual(
      ["applied", "interview", "offer", "queued", "rejected", "seen", "silent", "skipped", "suspicious"].sort(),
    );
    expect(userTargets("found").sort()).toEqual(["applied", "skipped", "suspicious"]);
    for (const s of APPLICATION_STATUSES) {
      expect(userTargets(s)).not.toContain(s);
      for (const t of userTargets(s)) expect(["found", "scored", "dry", "applying", "blocked"]).not.toContain(t);
    }
  });

  it("has a Turkish label for every reason code, note and error code", () => {
    for (const code of STATUS_REASONS) expect(STATUS_REASON_LABELS[code], code).toMatch(/\S/);
    for (const code of TRANSITION_NOTES) expect(TRANSITION_NOTE_LABELS[code], code).toMatch(/\S/);
    for (const code of TRANSITION_ERROR_CODES) expect(TRANSITION_ERROR_LABELS[code], code).toMatch(/\S/);
    expect(Object.keys(STATUS_REASON_LABELS).sort()).toEqual([...STATUS_REASONS].sort());
  });

  it("maps every stop reason to a blocked_items type", () => {
    for (const r of [...STOP_REASONS, "UNCERTAIN_SUBMIT" as const]) expect(BLOCKED_TYPES).toContain(STOP_REASON_BLOCKED_TYPE[r]);
  });
});
