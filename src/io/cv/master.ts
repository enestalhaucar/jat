import { constants, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { copyFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { type CvKind, type CvRejectCode, adaptForTectonic, checkCvFile } from "@/core/cv/upload";
import type { PreflightCheckResult, PreflightIssue } from "@/core/profile/preflight";
import { type BuildCvOptions, type CvBuildCode, type CvBuildFailure, buildCv, sha256Hex } from "@/io/cv/build";
import { CV_IS_EXAMPLE, cvIssue, isExampleCvText } from "@/io/cv/preflight";
import { type PdfReadCode, PdfReadError, hasReadableText, readSourcePdf } from "@/io/cv/source-pdf";
import { type Db, kvGet, kvSet } from "@/io/db/repo";
import { dataDir } from "@/io/paths";
import { TEMPLATE_PROFILE } from "@/io/profile/create";
import { withLock } from "@/io/profile/lock";
import { existingProfileDir } from "@/io/profile/names";
import { writeAtomic } from "@/io/profile/save";

/**
 * The owner's own CV (RULES §2): the only writer of cv/main.tex and cv/source.pdf, used by the
 * dashboard upload and `jat cv import`. Target names are fixed; nothing of the uploaded file's name
 * reaches the disk. The previous file is always copied to cv/backup/ first.
 *
 * The compiled preview goes to data/<profile>/cv/, so the profile folder still holds no built PDF.
 */

const TARGETS: Record<CvKind, string> = { tex: "main.tex", pdf: "source.pdf" };
const PREVIEW = "cv.pdf";
const BACKUP_DIR = "backup";
/** Every page is built so the owner can look at a CV that is too long; the verdict is ours. */
const PREVIEW_MAX_PAGES = 99;

/** The last build of cv/main.tex, per profile. */
export const MASTER_CV_KV_KEY = "master_cv";

export interface MasterCvRecord {
  /** sha256 (hex) of the main.tex that was built; another hash on disk means "not built yet". */
  hash: string;
  pages: number | null;
  /** null: ready (one page). */
  problem: PreflightIssue | null;
  log: string[];
  built_at: string;
}

export type CvImportCode = CvRejectCode | PdfReadCode | "CV_IS_EXAMPLE" | "CV_TEMPLATE_PROFILE" | "CV_FOLDER_UNSAFE";

export type CvImportResult =
  | { ok: false; code: CvImportCode; message_tr: string }
  | { ok: true; kind: "pdf"; pages: number; readable_text: boolean; backup: string | null }
  | { ok: true; kind: "tex"; backup: string | null; commented_out: number; build: MasterCvRecord };

const cvDir = (profile: string) => path.join(existingProfileDir(profile), "cv");
const previewPath = (profile: string) => path.join(dataDir(), profile, "cv", PREVIEW);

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

async function store(profile: string, kind: CvKind, content: Uint8Array, now: Date): Promise<string | null> {
  const root = existingProfileDir(profile);
  const dir = cvDir(profile);
  return withLock(root, async () => {
    const { backup, same } = await backUp(dir, TARGETS[kind], content, now);
    if (!same) await writeAtomic(path.join(dir, TARGETS[kind]), content);
    return backup;
  });
}

/** Builds cv/main.tex, writes the preview PDF and remembers the verdict for the dashboard. */
export async function buildMasterCv(
  profile: string,
  opts: { db: Db; now?: Date; build?: Pick<BuildCvOptions, "tectonic" | "timeoutMs"> },
): Promise<MasterCvRecord> {
  const now = opts.now ?? new Date();
  const preview = previewPath(profile);
  const r = await buildCv(path.join(cvDir(profile), TARGETS.tex), { ...opts.build, out: preview, maxPages: PREVIEW_MAX_PAGES });
  if (!r.ok) rmSync(preview, { force: true }); // never show the PDF of an earlier CV next to a failed build
  const failure: CvBuildFailure | null = !r.ok
    ? r
    : r.pages > 1
      ? { ok: false, code: "CV_NOT_ONE_PAGE", message: `the CV is ${r.pages} pages`, pages: r.pages }
      : null;
  const record: MasterCvRecord = {
    hash: r.hash ?? "",
    pages: r.pages ?? null,
    problem: failure ? cvIssue(failure) : null,
    log: failure?.log ?? [],
    built_at: now.toISOString(),
  };
  kvSet(opts.db, profile, MASTER_CV_KV_KEY, record, now);
  return record;
}

/** What a fresh build means for the preflight's "cv" check. */
export function cvVerdict(build: MasterCvRecord): PreflightCheckResult {
  return { problems: build.problem ? [build.problem] : [] };
}

/** Takes the owner's CV over into the profile. A refused file changes nothing. */
export async function importCv(
  profile: string,
  file: { name: string; bytes: Uint8Array },
  opts: { db: Db; now?: Date; build?: Pick<BuildCvOptions, "tectonic" | "timeoutMs"> },
): Promise<CvImportResult> {
  const now = opts.now ?? new Date();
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
      const backup = await store(profile, "pdf", file.bytes, now);
      return { ok: true, kind: "pdf", pages: pdf.pages, readable_text: hasReadableText(pdf), backup };
    } catch (err) {
      if (err instanceof PdfReadError) return { ok: false, code: err.code, message_tr: err.message_tr };
      throw err;
    }
  }
  const { text, commentedOut } = adaptForTectonic(checked.text);
  const backup = await store(profile, "tex", new TextEncoder().encode(text), now);
  return { ok: true, kind: "tex", backup, commented_out: commentedOut, build: await buildMasterCv(profile, { ...opts, now }) };
}

// ---------------------------------------------------------------------------------------------
// What the dashboard shows

/** "unbuilt": main.tex was placed or changed by hand since the last build. */
export type CvState = "none" | "pdf_waiting" | "example" | "unbuilt" | "ready" | "too_long" | "failed";

export interface CvView {
  state: CvState;
  pages: number | null;
  problem: string | null;
  log: string[];
  /** The preview PDF belongs to the current main.tex. */
  preview: boolean;
  /** cv/source.pdf exists. `waiting`: it is newer than main.tex, so it still has to be converted. */
  source: { waiting: boolean } | null;
}

function mtime(file: string): number | null {
  try {
    const s = statSync(file);
    return s.isFile() ? s.mtimeMs : null;
  } catch {
    return null;
  }
}

/** Reads files and the remembered build only; never compiles. */
export function loadCvView(db: Db, profile: string): CvView {
  const main = path.join(cvDir(profile), TARGETS.tex);
  const mainAt = mtime(main);
  const sourceAt = mtime(path.join(cvDir(profile), TARGETS.pdf));
  const view: CvView = {
    state: "none",
    pages: null,
    problem: null,
    log: [],
    preview: false,
    source: sourceAt === null ? null : { waiting: mainAt === null || sourceAt > mainAt },
  };
  if (mainAt === null) return view.source ? { ...view, state: "pdf_waiting" } : view;

  const tex = readFileSync(main);
  if (isExampleCvText(tex.toString("utf8"))) return { ...view, state: "example", problem: CV_IS_EXAMPLE.message_tr };
  const build = kvGet<MasterCvRecord>(db, profile, MASTER_CV_KV_KEY)?.value;
  if (!build || build.hash !== sha256Hex(tex)) return { ...view, state: "unbuilt" };
  const code = build.problem?.code as CvBuildCode | undefined;
  return {
    ...view,
    state: !code ? "ready" : code === "CV_NOT_ONE_PAGE" ? "too_long" : "failed",
    pages: build.pages,
    problem: build.problem?.message_tr ?? null,
    log: build.log,
    preview: build.pages !== null && mtime(previewPath(profile)) !== null,
  };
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
