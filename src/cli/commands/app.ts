import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { type Command, Option } from "commander";
import { coverCheck, coverRefusal, cvCheck } from "@/cli/commands/cv";
import { blacklistAnswer, checkSite, parseId, readInputFile } from "@/cli/commands/job";
import { limitsFor } from "@/cli/commands/limits";
import { profileAction } from "@/cli/commands/profile";
import { acceptedOrThrow, appSummary, cliTx, jobOf, requireApp, requireOpenRun, transitionOrThrow, workEvent } from "@/cli/lifecycle";
import { CliError, printJson } from "@/cli/output";
import type { CvText } from "@/core/cv/cover";
import type { CvKind } from "@/core/cv/upload";
import type { Answers, CvSettings, Profile, ProfileData } from "@/core/profile/schema";
import { chooseSalary } from "@/core/salary";
import { formSite, isSiteEnabled, searchOnlyReason, siteKey } from "@/core/sites";
import type { TransitionEvent } from "@/core/status";
import {
  type AgentSkipReason,
  APPLICATION_STATUSES,
  type ApplicationStatus,
  isApplicationStatus,
  type RecheckReason,
  type SkipReason,
} from "@/core/status-values";
import { type VisaAnswer, visaAnswer } from "@/core/visa";
import { type DuplicateJob, findPossibleDuplicate, findWinningDuplicate } from "@/io/applications/duplicates";
import { fileInside, type FolderPaths, folderPaths, isFile, localDate, newFolderPath, toAbsolute, writeFolder } from "@/io/applications/folder";
import { redecide } from "@/io/applications/redecide";
import { checkTransition, closeBlockedItems } from "@/io/applications/transitions";
import { sha256Hex } from "@/io/cv/build";
import { masterCvPath } from "@/io/cv/issues";
import { confirmedLinkedinCv, type EasyApplyRefusal, easyApplyRefusal, REFUSAL_HINTS } from "@/io/cv/linkedin";
import { type OwnerCv, type OwnerCvCheck, checkOwnerCv, employerFileName } from "@/io/cv/owner";
import { forgetAppCv, lastAppCv, lastCvBuild, recordAppCv } from "@/io/cv/record";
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
  /** as_is: upload cv_pdf_target as it is. tailored: edit cv_tex and build cv_pdf_target. */
  cv_mode: CvSettings["mode"];
  /** as_is: which of the owner's files cv_pdf_target is a copy of, and its pages. */
  cv_source: CvKind | null;
  cv_pages: number | null;
  /** null with as_is. */
  cv_tex: string | null;
  cv_pdf_target: string;
  /**
   * Only when the form is LinkedIn's own: the stored CV to select there, or why nothing may be sent
   * (RULES §4). null: another site's form.
   */
  easy_apply: { allowed: true; resume: string } | ({ allowed: false } & EasyApplyRefusal) | null;
  cover_path: string;
  evidence_path: string;
  salary: ReturnType<typeof salaryDefaults>;
  /** The address for the form. */
  email: string;
  /** Addresses that are also fine when the site fills in its own account's. */
  email_aliases: string[];
  answers: Answers;
  /** The sponsorship question for this job (RULES §7); `answers.requires_visa_sponsorship` is only its input. */
  visa: VisaAnswer;
}

/** `skipped`: leave this application; `status` says whether it was skipped or went to the owner's queue. */
export type PrepareAnswer =
  | PreparedAnswer
  | ({ skipped: true; application_id: number; status: ApplicationStatus; code: RecheckStop["code"] } & Record<string, unknown>);

/**
 * The owner's CV for `app prepare` and `app applying`, read before their transaction because reading
 * a PDF is asynchronous. undefined when the CV is tailored per job. `build`: compile an edited
 * main.tex first; never done right before a submit.
 */
export async function ownerCvFor(db: Db, profile: string, data: ProfileData, opts: { build: boolean }): Promise<OwnerCvCheck | undefined> {
  const { mode, max_pages: maxPages } = data.profile.cv;
  return mode === "as_is" ? checkOwnerCv(db, profile, { maxPages, build: opts.build ? {} : null }) : undefined;
}

/** The sendable CV of a check, or its problem as an error. */
function usableCv(check: OwnerCvCheck | undefined): OwnerCv {
  if (!check) throw new Error("cv.mode is as_is, but the caller did not read the owner's CV");
  if (!check.cv) throw new CliError(check.problem!.code, check.problem!.message_tr, { file: check.problem!.file });
  return check.cv;
}

/** Visa sponsorship for this posting; the listing's own location helps when the extraction has none. */
function visaFor(job: Job, data: ProfileData): VisaAnswer {
  const extracted = job.extracted as { location?: string | null; remote_allowed_regions?: string[] | null } | null;
  const place = { location: extracted?.location ?? job.location, remote_allowed_regions: extracted?.remote_allowed_regions ?? null };
  return visaAnswer(place, data.profile, data.answers);
}

/** The posting is applied to on LinkedIn itself: no other form address is known. */
function usesLinkedinForm(job: Job): boolean {
  return job.applyUrl && URL.canParse(job.applyUrl) ? siteKey(new URL(job.applyUrl).hostname) === "linkedin" : job.sourceSite === "linkedin";
}

function easyApplyFor(db: Db, job: Job, settings: Profile, cv: OwnerCv | null): PreparedAnswer["easy_apply"] {
  if (!usesLinkedinForm(job)) return null;
  const resume = employerFileName(settings.name);
  const refusal = easyApplyRefusal(db, job.profile, settings, cv ? { name: resume, hash: cv.hash } : undefined);
  return refusal ? { allowed: false, ...refusal } : { allowed: true, resume };
}

export function prepareApp(
  db: Db,
  profile: string,
  data: ProfileData,
  input: { appId: number; runId: number; force?: boolean; now?: Date; cv?: OwnerCvCheck },
): PrepareAnswer {
  const now = input.now ?? new Date();
  const asIs = data.profile.cv.mode === "as_is";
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

    const cv = asIs ? usableCv(input.cv) : null;
    const masterCv = asIs ? null : masterCvPath(profile);
    if (masterCv !== null && !isFile(masterCv)) throw new CliError("CV_MISSING", `profiles/${profile}/cv/main.tex not found`);

    // A folder made on an earlier day is reused: one application, one folder.
    const relative = app.folder ?? newFolderPath(profile, { id: app.id, company: job.company }, now);
    const paths = folderPaths(toAbsolute(relative));
    const already = existsSync(asIs ? paths.jobJson : paths.cvTex) && !input.force;
    writeFolder(paths.folder, { job: jobRecord(db, app, job, now), masterCv }, input.force ?? false);
    let target = paths.cvPdf;
    if (cv) {
      // Written again each time: the owner may have uploaded another CV since the folder was made.
      const pdf = path.join(relative, employerFileName(data.profile.name));
      target = toAbsolute(pdf);
      writeFileSync(target, cv.bytes);
      updateApplication(db, profile, app.id, { folder: relative, cvTexPath: null, cvPdfPath: pdf }, now);
      recordAppCv(db, profile, app.id, { source: cv.source, pdf, pdf_hash: cv.hash, pages: cv.pages }, now);
    } else {
      updateApplication(db, profile, app.id, { folder: relative, cvTexPath: folderPaths(relative).cvTex, cvPdfPath: null }, now);
      forgetAppCv(db, profile, app.id);
    }
    return {
      skipped: false,
      application_id: app.id,
      already_prepared: already,
      folder: paths.folder,
      cv_mode: data.profile.cv.mode,
      cv_source: cv?.source ?? null,
      cv_pages: cv?.pages ?? null,
      cv_tex: asIs ? null : paths.cvTex,
      cv_pdf_target: target,
      easy_apply: easyApplyFor(db, job, data.profile, cv),
      cover_path: paths.cover,
      evidence_path: paths.evidence,
      salary: salaryDefaults(data.profile),
      email: data.profile.email,
      email_aliases: data.profile.email_aliases,
      answers: data.answers,
      visa: visaFor(job, data),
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

function fileHash(file: string): string | null {
  return isFile(file) ? sha256Hex(readFileSync(file)) : null;
}

/** The CV's PDF relative to the data dir: the stored one, or cv.pdf of a tailored CV that was never stored. */
function cvPdfOf(app: Application, folder: AppFolder): string {
  return app.cvPdfPath ?? folder.relative.cvPdf;
}

/** What `app applying` stores about the CV that is about to be sent. */
interface CheckedCv {
  /** null when the owner's CV is sent as it is. */
  tex: string | null;
  texHash: string | null;
  pdf: string;
  pdfHash: string;
}

/** as_is: the prepared PDF must be, byte for byte, the owner's CV of this moment (RULES §6.0). */
function requireOwnerCv(app: Application, folder: AppFolder, check: OwnerCvCheck | undefined): CheckedCv {
  const pdf = cvPdfOf(app, folder);
  const pdfHash = fileHash(toAbsolute(pdf));
  const edited = check?.problem?.code === "CV_NOT_BUILT";
  if (edited || usableCv(check).hash !== pdfHash) {
    throw new CliError("CV_PDF_STALE", `${toAbsolute(pdf)} is not the owner's current CV; run app prepare again and upload the new cv_pdf_target`, {
      application_id: app.id,
    });
  }
  return { tex: null, texHash: null, pdf, pdfHash };
}

/** The folder's cv.pdf must be, byte for byte, the last passing build of the folder's current cv.tex. */
function requireTailoredCv(db: Db, profile: string, { absolute: paths, relative }: AppFolder): CheckedCv {
  const hash = cvTexHash(paths);
  const build = lastCvBuild(db, profile, paths.cvTex);
  if (!build) throw new CliError("CV_NOT_BUILT", "cv.tex has no passing build; run cv build");
  if (build.hash !== hash) {
    throw new CliError("CV_BUILD_STALE", "cv.tex changed after its last passing build; run cv build (and cv check) again");
  }
  if (!isFile(paths.cvPdf) || build.pdf !== realpathSync(paths.cvPdf)) {
    throw new CliError("CV_NOT_BUILT", `the last build did not write ${paths.cvPdf}; run cv build with that --out`);
  }
  const pdfHash = fileHash(paths.cvPdf)!;
  if (build.pdf_hash !== pdfHash) {
    throw new CliError("CV_PDF_STALE", `${paths.cvPdf} is not the PDF the last build of cv.tex wrote; run cv build again and upload the new file`);
  }
  const fabricated = cvCheck(profile, { tex: paths.cvTex });
  if (!fabricated.ok) {
    throw new CliError("CV_FABRICATION", "the tailored CV adds facts the master CV does not contain", { errors: fabricated.errors });
  }
  return { tex: relative.cvTex, texHash: hash, pdf: relative.cvPdf, pdfHash };
}

/**
 * LinkedIn's form takes no file (RULES §4): what is sent is the entry the agent selected there. It
 * must carry the name of the prepared CV, and the owner must have confirmed the upload of these bytes.
 * Returns the note that records it.
 */
function requireLinkedinResume(db: Db, app: Application, settings: Profile, cv: CheckedCv, selected: string | undefined): string {
  const name = path.basename(cv.pdf);
  const refusal = easyApplyRefusal(db, app.profile, settings, { name, hash: cv.pdfHash });
  if (refusal) throw new CliError(refusal.code, REFUSAL_HINTS[refusal.reason], { reason: refusal.reason });
  if (selected?.trim() !== name) {
    const got = selected === undefined ? "--resume is required on linkedin" : `${JSON.stringify(selected)} is selected`;
    throw new CliError("LINKEDIN_RESUME_MISMATCH", `${got}; the entry must be named exactly ${name}`, { resume: name });
  }
  const { confirmed_at } = confirmedLinkedinCv(db, app.profile)!;
  return `LinkedIn'de seçilen kayıtlı CV: ${name} (profil sahibi LinkedIn'e yüklediğini ${localDate(new Date(confirmed_at))} tarihinde onayladı)`;
}

/** A letter in the folder goes into the form, so it must pass the same check as `cover check` (RULES §6.2). */
function requireCheckedCover(profile: string, paths: FolderPaths, job: Job, master: CvText | undefined): void {
  const extracted = job.extracted as { company?: string | null; title?: string | null } | null;
  const allow = [job.company, job.title, extracted?.company, extracted?.title].filter((v): v is string => !!v?.trim());
  for (const file of [paths.cover, paths.coverText].filter(isFile)) {
    const result = coverCheck(profile, { file, allow }, master);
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
  input: { appId: number; runId: number; site: string; now?: Date; cv?: OwnerCvCheck; resume?: string },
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

    const searchOnly = searchOnlyReason(site, data.profile);
    if (searchOnly) throw new CliError("SITE_SEARCH_ONLY", REFUSAL_HINTS[searchOnly], { reason: searchOnly });
    if (!isSiteEnabled(data.profile.sites, site)) {
      throw new CliError("SITE_DISABLED", `${site} is switched off in profile.yaml > sites`, { site });
    }
    const job = jobOf(db, app);
    const stop = recheck(db, data, app, job, now);
    if (stop) return { stop, application_id: app.id };

    const folder = requireFolder(app);
    const cv = data.profile.cv.mode === "as_is" ? requireOwnerCv(app, folder, input.cv) : requireTailoredCv(db, profile, folder);
    const resumeNote = site === "linkedin" ? requireLinkedinResume(db, app, data.profile, cv, input.resume) : null;
    requireCheckedCover(profile, folder.absolute, job, input.cv?.cv?.text);

    // Counts may have moved since `limits check`; this is the last point before the quota is used.
    if (run.maxApplications !== null && runAttempts(db, run) >= run.maxApplications) {
      throw new CliError("RUN_MAX_REACHED", `run ${run.id} was started with --max ${run.maxApplications}`, { max: run.maxApplications });
    }
    const limit = limitsFor(db, profile, { site, company: job.company, settings: data.profile, now, random: () => 0 });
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
        cvTexPath: cv.tex,
        cvPdfPath: cv.pdf,
        cvBuildHash: cv.texHash,
        cvPdfHash: cv.pdfHash,
        // What an earlier dry run left is not the proof of this submit.
        evidencePath: null,
        answers: null,
      },
      now,
    );
    if (resumeNote) appendApplicationNote(db, profile, app.id, { text: resumeNote, by: "agent" }, now);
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
        cvPdfPath: isFile(toAbsolute(cvPdfOf(app, folder))) ? cvPdfOf(app, folder) : null,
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
    const byOwner = app.cvBuildHash === null && app.cvPdfHash === null;
    if (step.noop && (byOwner || !(missing.evidence || missing.answers))) return answer(app, true, []);

    const folder = requireFolder(app);
    const evidencePath = missing.evidence ? requireEvidence(folder, input.evidence) : undefined;
    const answers = missing.answers ? parseAnswersText(readInputFile(input.answersFile, "--answers-file")) : undefined;
    // Compared with what was sent, not with the owner's CV of now: a new upload must not lose this submit.
    if (app.cvBuildHash !== null && cvTexHash(folder.absolute) !== app.cvBuildHash) {
      throw new CliError(
        "CV_BUILD_STALE",
        "cv.tex is not the CV that was sent: it changed after app applying; undo that edit and run app submitted again",
        { application_id: app.id, sent_hash: app.cvBuildHash },
      );
    }
    if (app.cvPdfHash !== null && fileHash(toAbsolute(cvPdfOf(app, folder))) !== app.cvPdfHash) {
      throw new CliError("CV_PDF_STALE", `${cvPdfOf(app, folder)} is not the file that was checked before the submit; put it back and run app submitted again`, {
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
  const ownerCv = lastAppCv(db, profile, app.id);
  return {
    ...appSummary(db, app),
    codes: evaluation?.reasonCodes ?? [],
    score_reasons: evaluation?.scoreReasons ?? null,
    mode: app.mode,
    apply_site: app.applySite,
    queue_approved_at: app.queueApprovedAt,
    submitted_at: app.submittedAt,
    applied_elsewhere_at: app.appliedElsewhereAt,
    created_at: app.createdAt,
    updated_at: app.updatedAt,
    folder: abs(app.folder),
    cv_tex: abs(app.cvTexPath),
    cv_pdf: abs(app.cvPdfPath),
    cv_build_hash: app.cvBuildHash,
    cv_pdf_hash: ownerCv?.pdf_hash ?? app.cvPdfHash,
    cv_source: ownerCv?.source ?? null,
    cv_pages: ownerCv?.pages ?? null,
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
      "Re-check duplicate and blacklist, create the application folder with job.json and the CV → {folder, cv_mode, cv_pdf_target, cv_tex, easy_apply, " +
        "cover_path, evidence_path, salary, email, email_aliases, answers, visa}, or {skipped:true, code}. cv_mode as_is: cv_pdf_target is the owner's CV, " +
        "ready to upload; tailored: cv_tex is to be edited and built. A prepared folder is kept unless --force.",
    )
    .argument("<profile>", "profile name")
    .requiredOption("--app <id>", "application_id")
    .requiredOption("--run <id>", "run_id from run start")
    .option("--force", "start over: rewrite job.json and, with tailoring, overwrite cv.tex with the master CV")
    .action((profile: string, opts: { app: string; run: string; force?: boolean }) =>
      profileAction(async () => {
        const data = loadProfileOrThrow(profile);
        const input = { appId: parseId(opts.app, "--app"), runId: parseId(opts.run, "--run"), force: opts.force };
        const cv = await ownerCvFor(getDb(), profile, data, { build: true });
        printJson(prepareApp(getDb(), profile, data, { ...input, cv }));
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
    .option("--resume <name>", "linkedin only, and required there: the name of the stored CV that is selected in the form")
    .action((profile: string, opts: { app: string; run: string; site: string; resume?: string }) =>
      profileAction(async () => {
        const data = loadProfileOrThrow(profile);
        const input = { appId: parseId(opts.app, "--app"), runId: parseId(opts.run, "--run"), site: opts.site, resume: opts.resume };
        const cv = await ownerCvFor(getDb(), profile, data, { build: false });
        printJson(markApplying(getDb(), profile, data, { ...input, cv }));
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
