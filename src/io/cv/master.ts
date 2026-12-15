import { constants, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { copyFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { type CvKind, type CvRejectCode, adaptForTectonic, checkCvFile } from "@/core/cv/upload";
import type { PreflightIssue } from "@/core/profile/preflight";
import type { CvSettings } from "@/core/profile/schema";
import { type BuildCvOptions, buildCv, sha256Hex } from "@/io/cv/build";
import { CV_FILE, CV_TARGETS as TARGETS, cvDir, cvIssue, isExampleCvText, masterCvPath, pdfProblem, tooManyPages } from "@/io/cv/issues";
import { type PdfReadCode, PdfReadError, hasReadableText, readSourcePdf } from "@/io/cv/source-pdf";
import { type Db, kvGet, kvSet } from "@/io/db/repo";
import { dataDir } from "@/io/paths";
import { TEMPLATE_PROFILE } from "@/io/profile/create";
import { loadCvSettings } from "@/io/profile/load";
import { withLock } from "@/io/profile/lock";
import { existingProfileDir } from "@/io/profile/names";
import { writeAtomic } from "@/io/profile/save";

/**
 * The owner's own CV (RULES §2): the only writer of cv/main.tex and cv/source.pdf, used by the
 * dashboard upload and `jat cv import`. Target names are fixed; nothing of the uploaded file's name
 * reaches the disk. The previous file is always copied to cv/backup/ first.
 *
 * The compiled PDF goes to data/<profile>/cv/, so the profile folder still holds no built PDF.
 */

const PREVIEW = "cv.pdf";
const BACKUP_DIR = "backup";
/** Says which of the two files the owner uploaded last. */
const ACTIVE_FILE = "active.json";
/** Every page is built so the owner can look at a CV that is too long; the verdict is ours. */
const PREVIEW_MAX_PAGES = 99;

/** The last build of cv/main.tex, per profile. */
export const MASTER_CV_KV_KEY = "master_cv";

export interface MasterCvRecord {
  /** sha256 (hex) of the main.tex that was built; another hash on disk means "not built yet". */
  hash: string;
  /** null: it did not build. */
  pages: number | null;
  /** Why it did not build. Too many pages is not stored: the limit may change (buildProblem). */
  problem: PreflightIssue | null;
  /** sha256 (hex) of the compiled PDF. Missing in records of older versions: built again before it is sent. */
  pdf_hash?: string | null;
  log: string[];
  built_at: string;
}

export type CvImportCode = CvRejectCode | PdfReadCode | "CV_IS_EXAMPLE" | "CV_TEMPLATE_PROFILE" | "CV_FOLDER_UNSAFE";

export type CvImportResult =
  | { ok: false; code: CvImportCode; message_tr: string }
  /** `problem`: why this PDF cannot be sent as it is; it is stored all the same. */
  | { ok: true; kind: "pdf"; mode: CvSettings["mode"]; pages: number; readable_text: boolean; backup: string | null; problem: PreflightIssue | null }
  | { ok: true; kind: "tex"; mode: CvSettings["mode"]; backup: string | null; commented_out: number; build: MasterCvRecord };

/** The compiled cv/main.tex. */
export const previewPath = (profile: string) => path.join(dataDir(), profile, "cv", PREVIEW);

function isInside(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

/** "20261215-131502123" (UTC): sorts by time and is a safe file name. */
function stamp(now: Date): string {
  return now.toISOString().replace(/[-:.Z]/g, "").replace("T", "-");
}

/** Copies cv/<target> to cv/backup/<name>-<time>.<ext>; null when there is nothing to keep. */
async function backUp(dir: string, target: string, next: Uint8Array, now: Date): Promise<{ backup: string | null; same: boolean }> {
  const file = path.join(dir, target);
  let current: Buffer;
  try {
    current = await readFile(file);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { backup: null, same: false };
    throw err;
  }
  if (current.equals(next)) return { backup: null, same: true };
  await mkdir(path.join(dir, BACKUP_DIR), { recursive: true });
  const { name, ext } = path.parse(target);
  for (let n = 0; ; n++) {
    const backup = path.join(dir, BACKUP_DIR, `${name}-${stamp(now)}${n === 0 ? "" : `-${n}`}${ext}`);
    try {
      await copyFile(file, backup, constants.COPYFILE_EXCL);
      return { backup, same: false };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
  }
}

async function store(profile: string, kind: CvKind, content: Uint8Array, opts: { now: Date; activate: boolean }): Promise<string | null> {
  const root = existingProfileDir(profile);
  const dir = cvDir(profile);
  return withLock(root, async () => {
    const { backup, same } = await backUp(dir, TARGETS[kind], content, opts.now);
    if (!same) await writeAtomic(path.join(dir, TARGETS[kind]), content);
    if (opts.activate) await writeAtomic(path.join(dir, ACTIVE_FILE), `${JSON.stringify({ source: kind, at: opts.now.toISOString() })}\n`);
    return backup;
  });
}

function fileExists(file: string): boolean {
  return statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;
}

/**
 * Which file is the owner's CV (RULES §6.0): the one uploaded last, as recorded at the upload, never
 * guessed from file times. Files from before that record, or put there by hand: the PDF, which is
 * always the owner's own document while the .tex may be a conversion of it. null: no CV.
 */
export function activeCvSource(profile: string): CvKind | null {
  const pdf = fileExists(path.join(cvDir(profile), TARGETS.pdf));
  const tex = fileExists(masterCvPath(profile));
  if (!pdf || !tex) return pdf ? "pdf" : tex ? "tex" : null;
  try {
    const { source } = JSON.parse(readFileSync(path.join(cvDir(profile), ACTIVE_FILE), "utf8")) as { source?: unknown };
    return source === "tex" ? "tex" : "pdf";
  } catch {
    return "pdf";
  }
}

/** Builds cv/main.tex, keeps the PDF and remembers the result for the dashboard and for sending. */
export async function buildMasterCv(
  profile: string,
  opts: { db: Db; now?: Date; build?: Pick<BuildCvOptions, "tectonic" | "timeoutMs"> },
): Promise<MasterCvRecord> {
  const now = opts.now ?? new Date();
  const preview = previewPath(profile);
  const r = await buildCv(masterCvPath(profile), { ...opts.build, out: preview, maxPages: PREVIEW_MAX_PAGES });
  if (!r.ok) rmSync(preview, { force: true }); // never show the PDF of an earlier CV next to a failed build
  const record: MasterCvRecord = {
    hash: r.hash ?? "",
    pages: r.ok ? r.pages : null,
    problem: r.ok ? null : cvIssue(r, PREVIEW_MAX_PAGES),
    pdf_hash: r.ok ? r.pdf_hash : null,
    log: r.ok ? [] : (r.log ?? []),
    built_at: now.toISOString(),
  };
  kvSet(opts.db, profile, MASTER_CV_KV_KEY, record, now);
  return record;
}

/** The last build of the cv/main.tex that is there now, passed or failed. */
export function lastBuild(db: Db, profile: string): MasterCvRecord | null {
  const build = kvGet<MasterCvRecord>(db, profile, MASTER_CV_KV_KEY)?.value;
  return build && build.hash === sha256Hex(readFileSync(masterCvPath(profile))) ? build : null;
}

/** A passed build whose PDF is still the file that was written: it can be sent. */
export function currentBuild(db: Db, profile: string): MasterCvRecord | null {
  const build = lastBuild(db, profile);
  if (!build?.pdf_hash || build.pages === null || !fileExists(previewPath(profile))) return null;
  return sha256Hex(readFileSync(previewPath(profile))) === build.pdf_hash ? build : null;
}

/** Why a build cannot be used with this page limit; null: it can. */
export function buildProblem(build: MasterCvRecord, maxPages: number): PreflightIssue | null {
  if (build.pages === null) return build.problem;
  return build.pages > maxPages ? tooManyPages(CV_FILE, build.pages, maxPages) : null;
}

/**
 * Takes the owner's CV over into the profile. A refused file changes nothing. The file becomes the
 * one that is sent, except a `draft`: a .tex written from the CV that is already here.
 */
export async function importCv(
  profile: string,
  file: { name: string; bytes: Uint8Array },
  opts: { db: Db; now?: Date; draft?: boolean; build?: Pick<BuildCvOptions, "tectonic" | "timeoutMs"> },
): Promise<CvImportResult> {
  const now = opts.now ?? new Date();
  const { mode, max_pages: maxPages } = loadCvSettings(profile);
  const root = existingProfileDir(profile);
  if (profile === TEMPLATE_PROFILE) {
    // profiles/example is tracked by git: a real CV must never land there.
    return { ok: false, code: "CV_TEMPLATE_PROFILE", message_tr: "Örnek profile CV yüklenmez. Önce kendi profilini oluştur." };
  }
  const checked = checkCvFile(file.name, file.bytes);
  if (!checked.ok) return checked;
  if (checked.kind === "tex" && isExampleCvText(checked.text)) {
    return { ok: false, code: "CV_IS_EXAMPLE", message_tr: "Bu, JAT'ın örnek CV'si. Kendi CV'ni yükle." };
  }

  await mkdir(cvDir(profile), { recursive: true });
  if (!isInside(realpathSync(root), realpathSync(cvDir(profile)))) {
    return { ok: false, code: "CV_FOLDER_UNSAFE", message_tr: "Profilin cv klasörü başka bir yere bağlı (sembolik bağ). Gerçek bir klasör yap." };
  }

  if (checked.kind === "pdf") {
    try {
      const pdf = await readSourcePdf(file.bytes);
      const backup = await store(profile, "pdf", file.bytes, { now, activate: true });
      return { ok: true, kind: "pdf", mode, pages: pdf.pages, readable_text: hasReadableText(pdf), backup, problem: pdfProblem(pdf, maxPages) };
    } catch (err) {
      if (err instanceof PdfReadError) return { ok: false, code: err.code, message_tr: err.message_tr };
      throw err;
    }
  }
  const { text, commentedOut } = adaptForTectonic(checked.text);
  const backup = await store(profile, "tex", new TextEncoder().encode(text), { now, activate: !opts.draft });
  const build = await buildMasterCv(profile, { ...opts, now });
  return { ok: true, kind: "tex", mode, backup, commented_out: commentedOut, build: { ...build, problem: buildProblem(build, maxPages) } };
}

/** The two CV files the dashboard may serve, each only from its own folder, symlinks resolved. */
export function resolveCvFile(profile: string, name: unknown): { path: string; name: string; contentType: string } | null {
  if (name !== PREVIEW && name !== TARGETS.pdf) return null;
  try {
    const own = existingProfileDir(profile); // also validates the name
    const root = name === PREVIEW ? path.join(dataDir(), profile) : own;
    const file = realpathSync(path.join(root, "cv", name));
    if (!isInside(realpathSync(root), file) || !statSync(file).isFile()) return null;
    return { path: file, name, contentType: "application/pdf" };
  } catch {
    return null;
  }
}
