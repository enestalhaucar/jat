import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { type Command, Option } from "commander";
import { coverCheck, coverRefusal, cvCheck } from "@/cli/commands/cv";
import { blacklistAnswer, checkSite, parseId, readInputFile } from "@/cli/commands/job";
import { limitsFor } from "@/cli/commands/limits";
import { profileAction } from "@/cli/commands/profile";
import { acceptedOrThrow, appSummary, cliTx, jobOf, requireApp, requireOpenRun, transitionOrThrow, workEvent } from "@/cli/lifecycle";
import { CliError, printJson } from "@/cli/output";
import type { Answers, Profile, ProfileData } from "@/core/profile/schema";
import { chooseSalary } from "@/core/salary";
import { formSite, isSearchOnly, isSiteEnabled } from "@/core/sites";
import type { TransitionEvent } from "@/core/status";
import {
  type AgentSkipReason,
  APPLICATION_STATUSES,
  type ApplicationStatus,
  isApplicationStatus,
  type RecheckReason,
  type SkipReason,
} from "@/core/status-values";
import { type DuplicateJob, findPossibleDuplicate, findWinningDuplicate } from "@/io/applications/duplicates";
import { fileInside, type FolderPaths, folderPaths, isFile, newFolderPath, toAbsolute, writeFolder } from "@/io/applications/folder";
import { redecide } from "@/io/applications/redecide";
import { checkTransition, closeBlockedItems } from "@/io/applications/transitions";
import { sha256Hex } from "@/io/cv/build";
import { masterCvPath } from "@/io/cv/preflight";
import { lastCvBuild } from "@/io/cv/record";
import { getDb } from "@/io/db/client";
import {
  appendApplicationNote,
  type Application,
  applicationsByStatus,
  type Db,
  getJob,
  type Job,
  latestEvaluation,
  listBlockedItems,
  listStatusEvents,
  updateApplication,
} from "@/io/db/repo";
import { loadProfileOrThrow } from "@/io/profile/load";
import { existingProfileDir } from "@/io/profile/names";
import { runAttempts } from "@/io/runs";

/**
 * `jat app …` (plan P9b): prepare → applying → submitted, or prepare → dry-done in a dry run; skip
 * ends auto-decided work the application page contradicts.
 * Every step re-checks what makes a submit safe (duplicate, limits, the CV that was compiled),
 * because the agent can be interrupted between any two calls.
 */

// ---------------------------------------------------------------------------------------------
// prepare

interface SkipFinding {
  code: SkipReason;
  note: string;
  details: Record<string, unknown>;
}

function duplicateRef(d: DuplicateJob) {
  return { job_id: d.jobId, application_id: d.applicationId, application_status: d.status };
}

/** Why this posting must not be applied to any more, with what is known now (RULES §5, §10). */
function findSkip(db: Db, data: ProfileData, job: Job): SkipFinding | null {
  if (job.closed) return { code: "JOB_CLOSED", note: "İlan kapanmış", details: {} };
  const dup = findWinningDuplicate(db, job);
  if (dup) {
    return {
      code: "DUPLICATE",
      note: `Tekrar eden ilan: ilan #${dup.jobId} ile aynı ${dup.match === "url" ? "başvuru adresi" : "şirket, başlık ve yer"}`,
      details: { duplicate_of: duplicateRef(dup) },
    };
  }
  const extracted = job.extracted as { company?: string | null } | null;
  for (const [url, company] of [
    [job.url, job.company],
    [job.applyUrl ?? job.url, extracted?.company ?? job.company],
  ] as const) {
    const hit = blacklistAnswer(data, { url, company, title: job.title, rawText: job.rawText });
    if (hit) {
      return {
        code: "BLACKLISTED",
        note: `Kara listede: ${hit.code}${hit.detail ? ` (${hit.detail})` : ""}`,
        details: { reason_code: hit.code, detail: hit.detail ?? null },
      };
    }
  }
  return null;
}

/** Why the application left the work list when it was checked again, and where it went. */
export interface RecheckStop {
  status: ApplicationStatus;
  code: SkipReason | RecheckReason;
  details: Record<string, unknown>;
}

/**
 * The last look at a posting before it is worked on or sent, with what is known now. Moves the row
 * and says why, or returns null: go on. Call it inside the command's transaction.
 */
function recheck(db: Db, data: ProfileData, app: Application, job: Job, now: Date): RecheckStop | null {
  const { profile } = app;
  const skip = findSkip(db, data, job);
  if (skip) {
    const { application } = transitionOrThrow(db, app, { actor: "agent", kind: "skip", reason: skip.code }, { now });
    appendApplicationNote(db, profile, app.id, { text: skip.note, by: "agent" }, now);
    closeBlockedItems(db, profile, app.id, "skipped", now);
    return { status: application.status, code: skip.code, details: skip.details };
  }
  const changed = redecide(db, data, app, job, now);
  if (changed) return { status: changed.status, code: "CRITERIA_CHANGED", details: { codes: changed.codes } };
  const twin = findPossibleDuplicate(db, app, job);
  if (twin) {
    const { application } = transitionOrThrow(db, app, { actor: "system", kind: "recheck", reason: "POSSIBLE_DUPLICATE" }, { now });
    const other = getJob(db, profile, twin.jobId)!;
    const text = `Aynı şirket ve başlıkla başvuru #${twin.applicationId} gönderildi (${other.location ?? "yer belirtilmemiş"}). Farklı bir pozisyonsa kuyruktan onayla.`;
    appendApplicationNote(db, profile, app.id, { text, by: "system" }, now);
    return { status: application.status, code: "POSSIBLE_DUPLICATE", details: { possible_duplicate_of: duplicateRef(twin) } };
  }
  return null;
}

/** RULES §13 job.json: posting, raw text, score and its rationale. */
function jobRecord(db: Db, app: Application, job: Job, now: Date) {
  const evaluation = latestEvaluation(db, app.profile, job.id);
  return {
    application_id: app.id,
    job_id: job.id,
    source_site: job.sourceSite,
    url: job.url,
    apply_url: job.applyUrl,
    ats: job.ats,
    company: job.company,
    title: job.title,
    location: job.location,
    remote_type: job.remoteType,
    posting_language: job.postingLanguage,
    discovered_at: job.discoveredAt,
    prepared_at: now.toISOString(),
    evaluation: evaluation
      ? {
          decision: evaluation.decision,
          codes: evaluation.reasonCodes,
          score: evaluation.score,
          score_reasons: evaluation.scoreReasons,
          evaluated_at: evaluation.createdAt,
        }
      : null,
    extracted: job.extracted,
    raw_text: job.rawText,
  };
}

/** The default figure per currency; `jat salary` answers other bases, periods and ranges. */
function salaryDefaults(profile: Profile) {
  const pick = (currency: "TRY" | "USD" | "EUR") => {
    const c = chooseSalary(profile, { currency });
    if (!c.ok) throw new Error(`chooseSalary refused ${currency}`);
    return { amount: c.amount, basis: c.basis, period: c.period };
  };
  return { TRY: pick("TRY"), USD: pick("USD"), EUR: pick("EUR") };
}

export interface PreparedAnswer {
  skipped: false;
  application_id: number;
  /** True when the folder was already there and its cv.tex and job.json were kept. */
  already_prepared: boolean;
  folder: string;
  cv_tex: string;
  cv_pdf_target: string;
  cover_path: string;
  evidence_path: string;
  salary: ReturnType<typeof salaryDefaults>;
  /** The address for the form. */
  email: string;
  /** Addresses that are also fine when the site fills in its own account's. */
  email_aliases: string[];
  answers: Answers;
}

/** `skipped`: leave this application; `status` says whether it was skipped or went to the owner's queue. */
export type PrepareAnswer =
  | PreparedAnswer
  | ({ skipped: true; application_id: number; status: ApplicationStatus; code: RecheckStop["code"] } & Record<string, unknown>);

export function prepareApp(
  db: Db,
  profile: string,
  data: ProfileData,
  input: { appId: number; runId: number; force?: boolean; now?: Date },
): PrepareAnswer {
  const now = input.now ?? new Date();
  return cliTx(db, () => {
    const run = requireOpenRun(db, profile, input.runId);
    const app = requireApp(db, profile, input.appId);
    const event = workEvent(run.mode);
    acceptedOrThrow(app, event, checkTransition(db, profile, app, event, { mode: run.mode }));
    if (app.status === "applying") {
      throw new CliError("ILLEGAL_TRANSITION", `application ${app.id} is being submitted; it cannot be prepared again`, {
        application_id: app.id,
        status: app.status,
      });
    }
    const job = jobOf(db, app);

    const stop = recheck(db, data, app, job, now);
    if (stop) return { skipped: true, application_id: app.id, status: stop.status, code: stop.code, ...stop.details };

    const masterCv = masterCvPath(profile);
    if (!isFile(masterCv)) throw new CliError("CV_MISSING", `profiles/${profile}/cv/main.tex not found`);

    // A folder made on an earlier day is reused: one application, one folder.
    const relative = app.folder ?? newFolderPath(profile, { id: app.id, company: job.company }, now);
    const paths = folderPaths(toAbsolute(relative));
    const already = existsSync(paths.cvTex) && !input.force;
    writeFolder(paths.folder, { job: jobRecord(db, app, job, now), masterCv }, input.force ?? false);
    updateApplication(db, profile, app.id, { folder: relative, cvTexPath: folderPaths(relative).cvTex }, now);
    return {
      skipped: false,
      application_id: app.id,
      already_prepared: already,
      folder: paths.folder,
      cv_tex: paths.cvTex,
      cv_pdf_target: paths.cvPdf,
      cover_path: paths.cover,
      evidence_path: paths.evidence,
      salary: salaryDefaults(data.profile),
      email: data.profile.email,
      email_aliases: data.profile.email_aliases,
      answers: data.answers,
    };
  });
}

// ---------------------------------------------------------------------------------------------
// skip

/** `--reason` values → status reasons. */
export const APP_SKIP_REASONS = {
  posting_contradicts: "POSTING_CONTRADICTS",
  job_closed: "JOB_CLOSED",
} as const satisfies Record<string, AgentSkipReason>;
export type AppSkipReason = keyof typeof APP_SKIP_REASONS;
const MAX_SKIP_NOTE_LENGTH = 500;

/**
 * The application page shows what the posting did not ("US citizens only"), or the job is closed.
 * The note is what the owner reads later, so a contradiction must say what was found.
 */
export function skipApp(db: Db, profile: string, input: { appId: number; reason: AppSkipReason; note?: string | null; now?: Date }) {
  const now = input.now ?? new Date();
  const reason = APP_SKIP_REASONS[input.reason];
  const note = input.note?.trim() ?? "";
  if (note === "" && reason === "POSTING_CONTRADICTS") {
    throw new CliError("INVALID_VALUE", "--note is required with posting_contradicts: quote the condition on the page");
  }
  if (note.length > MAX_SKIP_NOTE_LENGTH) {
    throw new CliError("INVALID_VALUE", `--note must be at most ${MAX_SKIP_NOTE_LENGTH} characters`);
  }
  return cliTx(db, () => {
    const app = requireApp(db, profile, input.appId);
    const { changed, application } = transitionOrThrow(db, app, { actor: "agent", kind: "agent_skip", reason }, { now });
    if (changed) appendApplicationNote(db, profile, app.id, { text: note || "İlan kapanmış", by: "agent" }, now);
    return { ok: true, already: !changed, application_id: app.id, status: application.status, status_reason: application.statusReason };
  });
}

// ---------------------------------------------------------------------------------------------
// applying / dry-done / submitted

interface AppFolder {
  relative: FolderPaths;
  absolute: FolderPaths;
}

function requireFolder(app: Application): AppFolder {
  const folder = app.folder === null ? null : toAbsolute(app.folder);
  if (app.folder === null || folder === null || !existsSync(folder)) {
    throw new CliError("NOT_PREPARED", `application ${app.id} has no folder; run app prepare first`);
  }
  return { relative: folderPaths(app.folder), absolute: folderPaths(folder) };
}

function cvTexHash(paths: FolderPaths): string {
  if (!isFile(paths.cvTex)) throw new CliError("CV_MISSING", `${paths.cvTex} not found`);
  return sha256Hex(readFileSync(paths.cvTex));
}

function cvPdfHash(paths: FolderPaths): string | null {
  return isFile(paths.cvPdf) ? sha256Hex(readFileSync(paths.cvPdf)) : null;
}

/** The folder's cv.pdf must be, byte for byte, the last passing build of the folder's current cv.tex. */
function requireBuiltCv(db: Db, profile: string, paths: FolderPaths): { hash: string; pdfHash: string } {
  const hash = cvTexHash(paths);
  const build = lastCvBuild(db, profile, paths.cvTex);
  if (!build) throw new CliError("CV_NOT_BUILT", "cv.tex has no passing build; run cv build");
  if (build.hash !== hash) {
    throw new CliError("CV_BUILD_STALE", "cv.tex changed after its last passing build; run cv build (and cv check) again");
  }
  if (!isFile(paths.cvPdf) || build.pdf !== realpathSync(paths.cvPdf)) {
    throw new CliError("CV_NOT_BUILT", `the last build did not write ${paths.cvPdf}; run cv build with that --out`);
  }
  const pdfHash = cvPdfHash(paths)!;
  if (build.pdf_hash !== pdfHash) {
    throw new CliError("CV_PDF_STALE", `${paths.cvPdf} is not the PDF the last build of cv.tex wrote; run cv build again and upload the new file`);
  }
  return { hash, pdfHash };
}

/** A letter in the folder goes into the form, so it must pass the same check as `cover check` (RULES §6.2). */
function requireCheckedCover(profile: string, paths: FolderPaths, job: Job): void {
  const extracted = job.extracted as { company?: string | null; title?: string | null } | null;
  const allow = [job.company, job.title, extracted?.company, extracted?.title].filter((v): v is string => !!v?.trim());
  for (const file of [paths.cover, paths.coverText].filter(isFile)) {
    const result = coverCheck(profile, { file, allow });
    if (!result.ok) {
      const { code, message } = coverRefusal(result);
      const { words, errors, problems } = result;
      throw new CliError(code, `${path.basename(file)}: ${message}`, { file, words, errors, problems });
    }
  }
}

/**
 * The last gate before the click: everything is checked again here, in one transaction, because the
 * agent may have waited and filled the form for many minutes since `app prepare`. A refusal that
 * moves the row (duplicate, blacklist) is stored, then reported as an error like every other one.
 */
export function markApplying(
  db: Db,
  profile: string,
  data: ProfileData,
  input: { appId: number; runId: number; site: string; now?: Date },
) {
  const now = input.now ?? new Date();
  const site = formSite(checkSite(input.site));
  const result = cliTx(db, () => {
    const run = requireOpenRun(db, profile, input.runId);
    const app = requireApp(db, profile, input.appId);
    const event: TransitionEvent = { actor: "agent", kind: "about_to_submit" };
    const step = acceptedOrThrow(app, event, checkTransition(db, profile, app, event, { mode: run.mode }));
    if (step.noop) {
      return { ok: true, already: true, application_id: app.id, status: app.status, apply_site: app.applySite };
    }

    if (isSearchOnly(site)) {
      throw new CliError("SITE_SEARCH_ONLY", `${site} is only for finding jobs (RULES §4); apply on the company's own site or leave it to the owner`);
    }
    if (!isSiteEnabled(data.profile.sites, site)) {
      throw new CliError("SITE_DISABLED", `${site} is switched off in profile.yaml > sites`, { site });
    }
    const job = jobOf(db, app);
    const stop = recheck(db, data, app, job, now);
    if (stop) return { stop, application_id: app.id };

    const { relative, absolute } = requireFolder(app);
    const { hash, pdfHash } = requireBuiltCv(db, profile, absolute);
    const fabricated = cvCheck(profile, { tex: absolute.cvTex });
    if (!fabricated.ok) {
      throw new CliError("CV_FABRICATION", "the tailored CV adds facts the master CV does not contain", { errors: fabricated.errors });
    }

    requireCheckedCover(profile, absolute, job);

    // Counts may have moved since `limits check`; this is the last point before the quota is used.
    if (run.maxApplications !== null && runAttempts(db, run) >= run.maxApplications) {
      throw new CliError("RUN_MAX_REACHED", `run ${run.id} was started with --max ${run.maxApplications}`, { max: run.maxApplications });
    }
    const limit = limitsFor(db, profile, { site, company: job.company, limits: data.profile.limits, now, random: () => 0 });
    if (!limit.allowed) {
      const reset_at = "reset_at" in limit ? limit.reset_at : undefined;
      throw new CliError(limit.code, `${site} does not allow another application now (${limit.code})`, { reset_at });
    }
    // `wait` sleeps a random time inside the profile's range; here the shortest one is the limit (RULES §9).
    if (limit.wait_seconds > 0) {
      const { wait_seconds } = limit;
      throw new CliError("PACING", `the last application at ${site} was too recent; wait ${wait_seconds} s more`, { wait_seconds });
    }

    updateApplication(
      db,
      profile,
      app.id,
      {
        mode: "real",
        applySite: site,
        cvTexPath: relative.cvTex,
        cvPdfPath: relative.cvPdf,
        cvBuildHash: hash,
        cvPdfHash: pdfHash,
        // What an earlier dry run left is not the proof of this submit.
        evidencePath: null,
        answers: null,
      },
      now,
    );
    const { application } = transitionOrThrow(db, app, event, { mode: run.mode, now });
    return { ok: true, already: false, application_id: app.id, status: application.status, apply_site: application.applySite };
  });
  if (result.stop) {
    const { stop, application_id } = result;
    const where = stop.status === "queued" ? "it is back in the queue for the owner" : "it was skipped";
    throw new CliError(stop.code, `do not submit: ${stop.code}; ${where}`, { application_id, status: stop.status, ...stop.details });
  }
  return result;
}

function requireEvidence(folder: AppFolder, evidence: string): string {
  const r = fileInside(folder.absolute.folder, evidence);
  if (!r.ok) {
    const why = r.code === "PATH_NOT_ALLOWED" ? "must be inside the application folder" : "not found";
    throw new CliError(r.code, `--evidence ${why}: ${evidence}`, { path: evidence, folder: folder.absolute.folder });
  }
  return path.join(folder.relative.folder, r.relative);
}

export function markDryDone(
  db: Db,
  profile: string,
  input: { appId: number; runId: number; evidence?: string | null; now?: Date },
) {
  const now = input.now ?? new Date();
  return cliTx(db, () => {
    const run = requireOpenRun(db, profile, input.runId);
    const app = requireApp(db, profile, input.appId);
    const event: TransitionEvent = { actor: "agent", kind: "dry_prepared" };
    const step = acceptedOrThrow(app, event, checkTransition(db, profile, app, event, { mode: run.mode }));
    if (step.noop) return { ok: true, already: true, application_id: app.id, status: app.status };

    const folder = requireFolder(app);
    const evidencePath = input.evidence ? requireEvidence(folder, input.evidence) : undefined;
    // An earlier real submit attempt must keep counting against its day, so its row stays `real`.
    const attempted = listStatusEvents(db, profile, app.id).some((e) => e.toStatus === "applying");
    updateApplication(
      db,
      profile,
      app.id,
      {
        mode: attempted ? undefined : "dry",
        cvPdfPath: isFile(folder.absolute.cvPdf) ? folder.relative.cvPdf : null,
        coverPath: isFile(folder.absolute.cover) ? folder.relative.cover : null,
        evidencePath,
      },
      now,
    );
    const { application } = transitionOrThrow(db, app, event, { mode: run.mode, now });
    return { ok: true, already: false, application_id: app.id, status: application.status };
  });
}

/** Form answers as the agent typed them: a JSON object or array. */
export function parseAnswersText(text: string): unknown {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (err) {
    throw new CliError("INVALID_JSON", `--answers-file is not valid JSON: ${(err as Error).message}`);
  }
  if (typeof json !== "object" || json === null) {
    throw new CliError("INVALID_JSON", "--answers-file must hold a JSON object or array");
  }
  return json;
}

function pressedAt(db: Db, app: Application): Date | null {
  const event = listStatusEvents(db, app.profile, app.id).findLast((e) => e.toStatus === "applying");
  return event ? new Date(event.createdAt) : null;
}

/**
 * Records the confirmed submit. The "we received your application" mail may have moved the row to
 * applied first; then the status is right but the evidence (RULES §1.6, §13) is still missing, so it
 * is filled in. What is already stored is never replaced.
 */
export function markSubmitted(
  db: Db,
  profile: string,
  input: { appId: number; evidence: string; answersFile: string; now?: Date },
) {
  const now = input.now ?? new Date();
  return cliTx(db, () => {
    const app = requireApp(db, profile, input.appId);
    const event: TransitionEvent = { actor: "agent", kind: "submitted" };
    const step = acceptedOrThrow(app, event, checkTransition(db, profile, app, event));
    const answer = (a: Application, already: boolean, stored: string[]) => ({
      ok: true,
      already,
      stored,
      application_id: a.id,
      status: a.status,
      submitted_at: a.submittedAt,
    });
    const missing = step.noop ? { evidence: app.evidencePath === null, answers: app.answers === null } : { evidence: true, answers: true };
    // Without a hash the row never went through `app applying`: the owner applied themselves.
    if (step.noop && (app.cvBuildHash === null || !(missing.evidence || missing.answers))) return answer(app, true, []);

    const folder = requireFolder(app);
    const evidencePath = missing.evidence ? requireEvidence(folder, input.evidence) : undefined;
    const answers = missing.answers ? parseAnswersText(readInputFile(input.answersFile, "--answers-file")) : undefined;
    if (cvTexHash(folder.absolute) !== app.cvBuildHash) {
      throw new CliError(
        "CV_BUILD_STALE",
        "cv.tex is not the CV that was sent: it changed after app applying; undo that edit and run app submitted again",
        { application_id: app.id, sent_hash: app.cvBuildHash },
      );
    }
    if (app.cvPdfHash !== null && cvPdfHash(folder.absolute) !== app.cvPdfHash) {
      throw new CliError("CV_PDF_STALE", "cv.pdf is not the file that was checked before the submit; put it back and run app submitted again", {
        application_id: app.id,
        sent_hash: app.cvPdfHash,
      });
    }

    if (answers !== undefined) writeFileSync(folder.absolute.answers, `${JSON.stringify(answers, null, 2)}\n`);
    transitionOrThrow(db, app, event, { now });
    closeBlockedItems(db, profile, app.id, "applied", now);
    const updated = updateApplication(
      db,
      profile,
      app.id,
      {
        answers,
        evidencePath,
        coverPath: isFile(folder.absolute.cover) ? folder.relative.cover : null,
        // Settled by a mail: the submit happened when the button was pressed, not now.
        submittedAt: step.noop ? (app.submittedAt === null ? (pressedAt(db, app) ?? now) : undefined) : now,
      },
      now,
    );
    const stored = [evidencePath === undefined ? "" : "evidence", answers === undefined ? "" : "answers"].filter((s) => s !== "");
    return answer(updated, step.noop, stored);
  });
}

// ---------------------------------------------------------------------------------------------
// show / list

export function showApp(db: Db, profile: string, id: number) {
  const app = requireApp(db, profile, id);
  const evaluation = latestEvaluation(db, profile, app.jobId);
  const abs = (p: string | null) => (p === null ? null : toAbsolute(p));
  return {
    ...appSummary(db, app),
    codes: evaluation?.reasonCodes ?? [],
    score_reasons: evaluation?.scoreReasons ?? null,
    mode: app.mode,
    apply_site: app.applySite,
    queue_approved_at: app.queueApprovedAt,
    submitted_at: app.submittedAt,
    created_at: app.createdAt,
    updated_at: app.updatedAt,
    folder: abs(app.folder),
    cv_tex: abs(app.cvTexPath),
    cv_pdf: abs(app.cvPdfPath),
    cv_build_hash: app.cvBuildHash,
    cover_path: abs(app.coverPath),
    evidence_path: abs(app.evidencePath),
    answers: app.answers,
    notes: app.notes,
    history: listStatusEvents(db, profile, id).map((e) => ({
      from: e.fromStatus,
      to: e.toStatus,
      reason: e.reason,
      by: e.by,
      ...(e.submitRejected ? { submit_rejected: true } : {}),
      at: e.createdAt,
    })),
    blocked_items: listBlockedItems(db, profile, { state: "all", applicationId: id }).map((b) => ({
      id: b.id,
      type: b.type,
      text: b.text,
      url: b.url,
      created_at: b.createdAt,
      resolved_at: b.resolvedAt,
      resolution: b.resolution,
    })),
  };
}

export function parseStatuses(raw: string | undefined): readonly ApplicationStatus[] {
  if (raw === undefined) return APPLICATION_STATUSES;
  const names = raw.split(",").map((s) => s.trim()).filter((s) => s !== "");
  const bad = names.filter((s) => !isApplicationStatus(s));
  if (bad.length > 0 || names.length === 0) {
    throw new CliError("INVALID_VALUE", `--status must be a comma-separated list of: ${APPLICATION_STATUSES.join(", ")}`);
  }
  return names as ApplicationStatus[];
}

/** Most recently changed first. */
export function listApps(db: Db, profile: string, statuses: readonly ApplicationStatus[]) {
  const items = applicationsByStatus(db, profile, statuses).map((app) => ({
    ...appSummary(db, app),
    submitted_at: app.submittedAt,
    updated_at: app.updatedAt,
  }));
  return { count: items.length, items };
}

export function register(program: Command): void {
  const app = program.command("app").description("One application: prepare, skip, applying, submitted, dry-done, show, list.");

  app
    .command("prepare")
    .description(
      "Re-check duplicate and blacklist, create the application folder with cv.tex and job.json → {folder, cv_tex, cv_pdf_target, " +
        "cover_path, evidence_path, salary, email, email_aliases, answers}, or {skipped:true, code}. A prepared folder is kept unless --force.",
    )
    .argument("<profile>", "profile name")
    .requiredOption("--app <id>", "application_id")
    .requiredOption("--run <id>", "run_id from run start")
    .option("--force", "start over: overwrite cv.tex with the master CV and rewrite job.json")
    .action((profile: string, opts: { app: string; run: string; force?: boolean }) =>
      profileAction(() => {
        const data = loadProfileOrThrow(profile);
        const input = { appId: parseId(opts.app, "--app"), runId: parseId(opts.run, "--run"), force: opts.force };
        printJson(prepareApp(getDb(), profile, data, input));
      }),
    );

  app
    .command("skip")
    .description(
      "Give up auto-decided work before the submit: the application page contradicts the extraction, or the job is closed → {status, status_reason}. " +
        "Refused for queue items (the owner decides) and from applying on.",
    )
    .argument("<profile>", "profile name")
    .requiredOption("--app <id>", "application_id")
    .addOption(new Option("--reason <reason>", "why").choices(Object.keys(APP_SKIP_REASONS)).makeOptionMandatory())
    .option("--note <text>", `what the page says, at most ${MAX_SKIP_NOTE_LENGTH} characters; required with posting_contradicts`)
    .action((profile: string, opts: { app: string; reason: AppSkipReason; note?: string }) =>
      profileAction(() => {
        existingProfileDir(profile);
        printJson(skipApp(getDb(), profile, { appId: parseId(opts.app, "--app"), reason: opts.reason, note: opts.note ?? null }));
      }),
    );

  app
    .command("applying")
    .description(
      "Real run only: call it immediately BEFORE pressing submit. Checks duplicates, the blacklist, the site, the CV, the limits and the pause since " +
        "the last submit there, then uses up one application of today's quota.",
    )
    .argument("<profile>", "profile name")
    .requiredOption("--app <id>", "application_id")
    .requiredOption("--run <id>", "run_id from run start")
    .requiredOption("--site <site>", "site where the form is submitted (greenhouse, indeed, …); glassdoor means Indeed's form")
    .action((profile: string, opts: { app: string; run: string; site: string }) =>
      profileAction(() => {
        const data = loadProfileOrThrow(profile);
        const input = { appId: parseId(opts.app, "--app"), runId: parseId(opts.run, "--run"), site: opts.site };
        printJson(markApplying(getDb(), profile, data, input));
      }),
    );

  app
    .command("submitted")
    .description("Call it right AFTER the site confirmed the submission. Stores evidence, answers and the time. Calling it twice changes nothing; after a receipt mail it fills in what is missing.")
    .argument("<profile>", "profile name")
    .requiredOption("--app <id>", "application_id")
    .requiredOption("--evidence <path>", "screenshot of the confirmation, inside the application folder")
    .requiredOption("--answers-file <path>", "UTF-8 JSON (object or array) with every answer typed into the form")
    .action((profile: string, opts: { app: string; evidence: string; answersFile: string }) =>
      profileAction(() => {
        existingProfileDir(profile);
        const input = { appId: parseId(opts.app, "--app"), evidence: opts.evidence, answersFile: opts.answersFile };
        printJson(markSubmitted(getDb(), profile, input));
      }),
    );

  app
    .command("dry-done")
    .description("Dry run only: everything is prepared and the form is filled, submit was not pressed. Does not count against limits.")
    .argument("<profile>", "profile name")
    .requiredOption("--app <id>", "application_id")
    .requiredOption("--run <id>", "run_id from run start")
    .option("--evidence <path>", "screenshot of the filled form, inside the application folder")
    .action((profile: string, opts: { app: string; run: string; evidence?: string }) =>
      profileAction(() => {
        existingProfileDir(profile);
        const input = { appId: parseId(opts.app, "--app"), runId: parseId(opts.run, "--run"), evidence: opts.evidence ?? null };
        printJson(markDryDone(getDb(), profile, input));
      }),
    );

  app
    .command("show")
    .description("One application with its files, answers, notes, status history and blocked items.")
    .argument("<profile>", "profile name")
    .requiredOption("--app <id>", "application_id")
    .action((profile: string, opts: { app: string }) =>
      profileAction(() => {
        existingProfileDir(profile);
        printJson(showApp(getDb(), profile, parseId(opts.app, "--app")));
      }),
    );

  app
    .command("list")
    .description("Applications, most recently changed first → {count, items}.")
    .argument("<profile>", "profile name")
    .option("--status <statuses>", "comma-separated statuses, e.g. blocked,queued (default: all)")
    .action((profile: string, opts: { status?: string }) =>
      profileAction(() => {
        existingProfileDir(profile);
        printJson(listApps(getDb(), profile, parseStatuses(opts.status)));
      }),
    );
}
