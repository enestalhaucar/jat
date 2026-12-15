import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { getApplication, type Db } from "@/io/db/repo";
import { dataDir } from "@/io/paths";
import { isValidProfileName } from "@/io/profile/names";

/**
 * Serving application files (RULES §13) to the dashboard. The only files ever served are the
 * names in APPLICATION_FILES, from the folder stored for the application, and only when the
 * resolved real path (symlinks followed) lies inside data/<profile>/applications/. Anything else
 * is `null` — the route turns that into a bare 404 without saying why.
 */

export const APPLICATION_FILES = {
  "cv.pdf": { contentType: "application/pdf", label: "CV (PDF)" },
  "cover.md": { contentType: "text/plain; charset=utf-8", label: "Ön yazı" },
  "answers.json": { contentType: "application/json; charset=utf-8", label: "Form cevapları" },
  "confirmation.png": { contentType: "image/png", label: "Onay ekranı" },
  "job.json": { contentType: "application/json; charset=utf-8", label: "İlan kaydı" },
} as const;

export type ApplicationFileName = keyof typeof APPLICATION_FILES;

export function isApplicationFileName(name: unknown): name is ApplicationFileName {
  return typeof name === "string" && Object.prototype.hasOwnProperty.call(APPLICATION_FILES, name);
}

/** Text files shown inline on the detail page are cut at this size. */
export const MAX_TEXT_BYTES = 256 * 1024;

export interface ResolvedFile {
  /** Real path of the file, inside the applications root. */
  path: string;
  /** Name on disk: an unchanged CV has the owner's name in it ("Ayse-Kaya-CV.pdf"). */
  name: string;
  contentType: string;
}

function isInside(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

/** Real path of data/<profile>/applications, or null when it does not exist. */
export function applicationsRoot(profile: string): string | null {
  if (!isValidProfileName(profile)) return null;
  try {
    return realpathSync(path.join(dataDir(), profile, "applications"));
  } catch {
    return null;
  }
}

/**
 * Resolves `name` inside `folder` (a stored folder value); null unless it is a safe regular file.
 * "cv.pdf" means the PDF that was prepared for the application: the stored `cvPdfPath` names it.
 */
export function resolveFolderFile(profile: string, folder: string | null, name: unknown, cvPdfPath: string | null = null): ResolvedFile | null {
  if (!folder || folder.includes("\0") || !isApplicationFileName(name)) return null;
  const root = applicationsRoot(profile);
  if (!root) return null;
  const onDisk = name === "cv.pdf" && cvPdfPath?.endsWith(".pdf") ? path.basename(cvPdfPath) : name;
  try {
    const folderReal = realpathSync(path.resolve(dataDir(), folder));
    if (!isInside(root, folderReal)) return null;
    const fileReal = realpathSync(path.join(folderReal, onDisk));
    // The folder itself may be a link to somewhere else inside the root; the file must still be in root.
    if (!isInside(root, fileReal)) return null;
    if (!statSync(fileReal).isFile()) return null;
    return { path: fileReal, name: onDisk, contentType: APPLICATION_FILES[name].contentType };
  } catch {
    return null;
  }
}

/** The file of an application of `profile`; null for another profile's application or anything unsafe. */
export function resolveApplicationFile(db: Db, profile: string, appId: unknown, name: unknown): ResolvedFile | null {
  const id = typeof appId === "string" && /^[0-9]{1,15}$/.test(appId) ? Number(appId) : typeof appId === "number" ? appId : NaN;
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const app = getApplication(db, profile, id);
  if (!app) return null;
  return resolveFolderFile(profile, app.folder, name, app.cvPdfPath);
}

/** Which of the known files exist (and are safe to serve) in the folder. */
export function existingFiles(profile: string, folder: string | null, cvPdfPath: string | null = null): Record<ApplicationFileName, boolean> {
  const out = {} as Record<ApplicationFileName, boolean>;
  for (const name of Object.keys(APPLICATION_FILES) as ApplicationFileName[]) {
    out[name] = resolveFolderFile(profile, folder, name, cvPdfPath) !== null;
  }
  return out;
}

/** Text of a served file (cover.md, answers.json), capped; null when it is missing or unsafe. */
export function readFolderText(profile: string, folder: string | null, name: ApplicationFileName): string | null {
  const file = resolveFolderFile(profile, folder, name);
  if (!file || !existsSync(file.path)) return null;
  const buf = readFileSync(file.path);
  return buf.subarray(0, MAX_TEXT_BYTES).toString("utf8");
}
