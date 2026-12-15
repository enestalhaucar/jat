import { copyFileSync, existsSync, mkdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DEFAULT_TIME_ZONE } from "@/core/limits";
import { foldText } from "@/core/text";
import { dataDir } from "@/io/paths";

/**
 * The application folder (RULES §13): data/<profile>/applications/<YYYY-MM-DD>-<company>-<app id>/.
 * The database stores paths relative to the data dir ("enes/applications/2026-12-15-acme-7/cv.pdf"),
 * so a moved repo keeps working; toAbsolute() turns them back.
 */

export const MAX_SLUG_LENGTH = 40;

/** File names inside the folder. */
export const APP_FILES = {
  job: "job.json",
  cvTex: "cv.tex",
  cvPdf: "cv.pdf",
  cover: "cover.md",
  /** The same letter as plain text, for forms that only take a file. */
  coverText: "cover.txt",
  answers: "answers.json",
  evidence: "confirmation.png",
} as const;

/** ASCII [a-z0-9-] only, so a company name can never carry a path: "../../x Şirket A.Ş." → "x-sirket-a-s". */
export function companySlug(company: string): string {
  const slug = foldText(company)
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, MAX_SLUG_LENGTH + 1)
    .replace(/^-+/, "")
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/-+$/, "");
  return slug === "" ? "company" : slug;
}

/** "2026-12-15" on the owner's calendar. */
export function localDate(now: Date, timeZone: string = DEFAULT_TIME_ZONE): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Path of a new application folder, relative to the data dir. */
export function newFolderPath(
  profile: string,
  app: { id: number; company: string },
  now: Date,
  timeZone: string = DEFAULT_TIME_ZONE,
): string {
  return path.join(profile, "applications", `${localDate(now, timeZone)}-${companySlug(app.company)}-${app.id}`);
}

export function toAbsolute(relative: string): string {
  return path.join(dataDir(), relative);
}

export interface FolderPaths {
  folder: string;
  jobJson: string;
  cvTex: string;
  cvPdf: string;
  cover: string;
  coverText: string;
  answers: string;
  evidence: string;
}

/** Every path of an application folder, under `folder` as given (relative or absolute). */
export function folderPaths(folder: string): FolderPaths {
  const file = (name: string) => path.join(folder, name);
  return {
    folder,
    jobJson: file(APP_FILES.job),
    cvTex: file(APP_FILES.cvTex),
    cvPdf: file(APP_FILES.cvPdf),
    cover: file(APP_FILES.cover),
    coverText: file(APP_FILES.coverText),
    answers: file(APP_FILES.answers),
    evidence: file(APP_FILES.evidence),
  };
}

export function isFile(p: string): boolean {
  return statSync(p, { throwIfNoEntry: false })?.isFile() ?? false;
}

/** Creates the folder and writes job.json and, to be tailored, a copy of the master CV; existing files are kept unless `force`. */
export function writeFolder(folder: string, content: { job: unknown; masterCv: string | null }, force: boolean): void {
  const paths = folderPaths(folder);
  mkdirSync(folder, { recursive: true });
  if (content.masterCv !== null && (force || !existsSync(paths.cvTex))) copyFileSync(content.masterCv, paths.cvTex);
  if (force || !existsSync(paths.jobJson)) writeFileSync(paths.jobJson, `${JSON.stringify(content.job, null, 2)}\n`);
}

function isInside(child: string, root: string): boolean {
  const rel = path.relative(root, child);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

export type InsideResult = { ok: true; relative: string } | { ok: false; code: "PATH_NOT_ALLOWED" | "FILE_NOT_FOUND" };

/**
 * An existing file inside `folder` after resolving symlinks; `relative` is its path in the folder.
 * A link in the folder that points outside is PATH_NOT_ALLOWED.
 */
export function fileInside(folder: string, file: string): InsideResult {
  const resolved = path.resolve(file);
  const root = realpathSync(folder);
  let target: string;
  try {
    target = realpathSync(resolved);
  } catch {
    const inside = isInside(resolved, root) || isInside(resolved, path.resolve(folder));
    return { ok: false, code: inside ? "FILE_NOT_FOUND" : "PATH_NOT_ALLOWED" };
  }
  if (!isInside(target, root)) return { ok: false, code: "PATH_NOT_ALLOWED" };
  return isFile(target) ? { ok: true, relative: path.relative(root, target) } : { ok: false, code: "FILE_NOT_FOUND" };
}
