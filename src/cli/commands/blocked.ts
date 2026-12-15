import { type Command, Option } from "commander";
import { addAnswer } from "@/cli/commands/answers";
import { parseId } from "@/cli/commands/job";
import { profileAction } from "@/cli/commands/profile";
import { acceptedOrThrow, cliTx, jobOf, requireApp, transitionOrThrow } from "@/cli/lifecycle";
import { CliError, printJson } from "@/cli/output";
import { canonicalUrl } from "@/core/rules/normalize";
import type { TransitionEvent } from "@/core/status";
import {
  isOwnerOnlyReason,
  STOP_REASON_BLOCKED_TYPE,
  STOP_REASONS,
  type StopReason,
  SUSPICIOUS_REASONS,
  type SuspiciousReason,
} from "@/core/status-values";
import { checkTransition, closeBlockedItems } from "@/io/applications/transitions";
import { getDb } from "@/io/db/client";
import {
  appendApplicationNote,
  type BlockedItem,
  type Db,
  getApplication,
  getBlockedItem,
  insertBlockedItem,
  listBlockedItems,
  resolveBlockedItem,
} from "@/io/db/repo";
import { existingProfileDir } from "@/io/profile/names";

/**
 * `jat blocked add | list | resolve` (RULES §7, §10). `add` takes every row of the §10 table: stop
 * conditions open a blocked item, a closed posting is skipped, a scam sign marks it suspicious.
 * The status module decides whether a stop lands in `blocked` or back in `queued`. After `app
 * applying` every stop is an uncertain submit, unless the agent saw the form refuse it.
 */

export const BLOCK_REASONS = [...STOP_REASONS, "JOB_CLOSED", ...SUSPICIOUS_REASONS] as const;
export type BlockReason = (typeof BLOCK_REASONS)[number];
export const RESOLVE_TARGETS = ["retry", "queued", "skipped"] as const;
export type ResolveTarget = (typeof RESOLVE_TARGETS)[number];
const MAX_TEXT_LENGTH = 2000;

function isStop(reason: BlockReason): reason is StopReason {
  return (STOP_REASONS as readonly string[]).includes(reason);
}

function eventFor(reason: BlockReason, submitRejected: boolean): TransitionEvent {
  if (isStop(reason)) return { actor: "agent", kind: "stop", reason, submitRejected };
  if (reason === "JOB_CLOSED") return { actor: "agent", kind: "skip", reason };
  return { actor: "agent", kind: "mark_suspicious", reason: reason as SuspiciousReason };
}

/** Links are shown on the dashboard, so only http(s) is stored. */
function checkUrl(raw: string): string {
  if (canonicalUrl(raw) === null) throw new CliError("INVALID_URL", `--url is not an http(s) URL: ${JSON.stringify(raw)}`);
  return raw.trim();
}

export interface AddBlockedInput {
  appId: number;
  reason: BlockReason;
  text: string;
  url?: string | null;
  /** The submit was pressed and the form is still open, naming the field it refuses. */
  submitRejected?: boolean;
  now?: Date;
}

/** A form can stop on several questions: each text gets its own item, the same text only one. */
export function addBlocked(db: Db, profile: string, input: AddBlockedInput) {
  const text = input.text.trim().slice(0, MAX_TEXT_LENGTH);
  if (text === "") throw new CliError("INVALID_VALUE", "--text must not be empty");
  const url = input.url ? checkUrl(input.url) : null;
  const { reason, now, submitRejected = false } = input;
  if (submitRejected && (!isStop(reason) || isOwnerOnlyReason(reason))) {
    throw new CliError("INVALID_VALUE", `--submit-rejected does not go with ${reason}: it says the site refused the form, so nothing was sent`);
  }
  return cliTx(db, () => {
    const app = requireApp(db, profile, input.appId);
    const job = jobOf(db, app);
    const { changed, application } = transitionOrThrow(db, app, eventFor(reason, submitRejected), { now });
    const answer = {
      ok: true,
      application_id: app.id,
      reason,
      status: application.status,
      status_reason: application.statusReason,
      status_changed: changed,
    };

    if (!isStop(reason)) {
      if (changed) {
        appendApplicationNote(db, profile, app.id, { text, by: "agent" }, now);
        closeBlockedItems(db, profile, app.id, application.status, now);
      }
      return { ...answer, item_id: null, already: !changed };
    }
    const type = STOP_REASON_BLOCKED_TYPE[reason];
    const same = listBlockedItems(db, profile, { applicationId: app.id }).find((i) => i.type === type && i.text === text);
    const item =
      same ??
      insertBlockedItem(db, { profile, type, applicationId: app.id, jobId: job.id, text, url: url ?? job.applyUrl ?? job.url, now });
    return { ...answer, item_id: item.id, already: same !== undefined };
  });
}

export function listBlocked(db: Db, profile: string, opts: { open?: boolean } = {}) {
  const items = listBlockedItems(db, profile, { state: opts.open ? "open" : "all" }).map((item) => {
    const app = item.applicationId === null ? undefined : getApplication(db, profile, item.applicationId);
    const job = app && jobOf(db, app);
    return {
      id: item.id,
      type: item.type,
      text: item.text,
      url: item.url,
      application_id: item.applicationId,
      company: job?.company ?? null,
      title: job?.title ?? null,
      status: app?.status ?? null,
      status_reason: app?.statusReason ?? null,
      created_at: item.createdAt,
      resolved_at: item.resolvedAt,
      resolution: item.resolution,
    };
  });
  return { count: items.length, items };
}

function requireItem(db: Db, profile: string, id: number): BlockedItem & { applicationId: number } {
  const item = getBlockedItem(db, profile, id);
  if (!item || item.applicationId === null) {
    throw new CliError("BLOCKED_ITEM_NOT_FOUND", `blocked item ${id} not found for profile ${profile}`);
  }
  return { ...item, applicationId: item.applicationId };
}

export interface ResolveInput {
  itemId: number;
  to: ResolveTarget;
  answer?: string | null;
  now?: Date;
}

/**
 * Resolves one item. The application leaves `blocked` only with its last open item, so a form with
 * three unknown questions is not retried after the first answer; `skipped` ends all of them.
 * Once the submit was pressed the owner decides: USER_DECISION_REQUIRED (RULES §8).
 */
export function resolveBlocked(db: Db, profile: string, input: ResolveInput) {
  const { now, to } = input;
  return cliTx(db, () => {
    const item = requireItem(db, profile, input.itemId);
    const app = requireApp(db, profile, item.applicationId);
    const answer = (extra: { already: boolean; changed: boolean; status: string; open: number }) => ({
      ok: true,
      already: extra.already,
      item_id: item.id,
      application_id: app.id,
      status: extra.status,
      status_changed: extra.changed,
      open_items: extra.open,
    });
    const openCount = () => listBlockedItems(db, profile, { applicationId: app.id }).length;
    if (item.resolvedAt !== null) return answer({ already: true, changed: false, status: app.status, open: openCount() });

    const event: TransitionEvent = { actor: "agent", kind: "resolve_block", to };
    acceptedOrThrow(app, event, checkTransition(db, profile, app, event));
    const given = input.answer?.trim();
    resolveBlockedItem(db, profile, item.id, given ? `${to}: ${given.slice(0, MAX_TEXT_LENGTH)}` : to, now);
    if (to === "skipped") closeBlockedItems(db, profile, app.id, to, now);
    const open = openCount();
    if (open > 0) return answer({ already: false, changed: false, status: app.status, open });
    const { changed, application } = transitionOrThrow(db, app, event, { now });
    return answer({ already: false, changed, status: application.status, open });
  });
}

/**
 * RULES §7: an answer to an unknown question goes to answers.yaml and then the application is
 * retried. The bank is written first: if that fails the item stays open.
 */
export async function resolveWithAnswer(db: Db, profile: string, input: ResolveInput) {
  const item = requireItem(db, profile, input.itemId);
  const app = requireApp(db, profile, item.applicationId);
  let answer_saved: string | null = null;
  if (input.answer?.trim() && item.type === "question" && item.text && item.resolvedAt === null && input.to !== "skipped") {
    const event: TransitionEvent = { actor: "agent", kind: "resolve_block", to: input.to };
    acceptedOrThrow(app, event, checkTransition(db, profile, app, event)); // refused → nothing is written
    answer_saved = (await addAnswer(profile, item.text, input.answer)).status;
  }
  return { ...resolveBlocked(db, profile, input), answer_saved };
}

export function register(program: Command): void {
  const blocked = program.command("blocked").description("What stopped an application and how it was resolved (RULES §7, §10).");

  blocked
    .command("add")
    .description(
      "Record why an application stopped. Stop reasons move it to blocked or back to queued and open an item; JOB_CLOSED skips it; " +
        "scam reasons mark it suspicious → {item_id, status, status_reason}. After app applying a stop is an uncertain submit that only the owner " +
        "settles, unless --submit-rejected.",
    )
    .argument("<profile>", "profile name")
    .requiredOption("--app <id>", "application_id")
    .addOption(new Option("--reason <code>", "RULES §10 reason").choices(BLOCK_REASONS).makeOptionMandatory())
    .requiredOption("--text <text>", "the question exactly as asked, or what the owner has to do")
    .option("--url <url>", "link for the owner (default: the apply URL)")
    .option("--submit-rejected", "submit was pressed and the form is still open, showing which field it refuses (put the error in --text)")
    .action((profile: string, opts: { app: string; reason: BlockReason; text: string; url?: string; submitRejected?: boolean }) =>
      profileAction(() => {
        existingProfileDir(profile);
        const input = {
          appId: parseId(opts.app, "--app"),
          reason: opts.reason,
          text: opts.text,
          url: opts.url ?? null,
          submitRejected: opts.submitRejected,
        };
        printJson(addBlocked(getDb(), profile, input));
      }),
    );

  blocked
    .command("list")
    .description("Blocked items, oldest first → {count, items}.")
    .argument("<profile>", "profile name")
    .option("--open", "only unresolved items")
    .action((profile: string, opts: { open?: boolean }) =>
      profileAction(() => {
        existingProfileDir(profile);
        printJson(listBlocked(getDb(), profile, opts));
      }),
    );

  blocked
    .command("resolve")
    .description(
      "Resolve an item after the owner answered in chat. The application moves when its last open item is resolved. With --answer a question " +
        "is also saved to answers.yaml. An uncertain submit is refused (USER_DECISION_REQUIRED): only the owner decides it.",
    )
    .argument("<profile>", "profile name")
    .requiredOption("--item <id>", "item id from blocked list")
    .addOption(
      new Option("--to <target>", "retry: the cause is fixed; queued: back to the queue; skipped: give up").choices(RESOLVE_TARGETS).makeOptionMandatory(),
    )
    .option("--answer <text>", "the owner's answer")
    .action((profile: string, opts: { item: string; to: ResolveTarget; answer?: string }) =>
      profileAction(async () => {
        existingProfileDir(profile);
        const input = { itemId: parseId(opts.item, "--item"), to: opts.to, answer: opts.answer ?? null };
        printJson(await resolveWithAnswer(getDb(), profile, input));
      }),
    );
}
