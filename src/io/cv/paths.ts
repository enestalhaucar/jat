import { existsSync, lstatSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { dataDir } from "@/io/paths";
import { existingProfileDir } from "@/io/profile/names";

/**
 * Where `jat cv` / `jat cover` may read and write: inside the data dir or the profile's own
 * folder, after resolving symlinks. P9b narrows this to the application folder.
 */

export type CvPathErrorCode = "PATH_NOT_ALLOWED" | "FILE_NOT_FOUND" | "INVALID_PATH";

export class CvPathError extends Error {
  constructor(
    readonly code: CvPathErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "CvPathError";
  }
}

function real(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

/** Real path of `p`, or of its nearest existing ancestor joined with the missing rest. */
function realOfMaybeMissing(p: string): string {
  let dir = path.resolve(p);
  const rest: string[] = [];
  while (!existsSync(dir)) {
    // A dangling symlink would let a write land wherever it points.
    if (lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new CvPathError("PATH_NOT_ALLOWED", `broken symbolic link: ${p}`, { path: p });
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    rest.unshift(path.basename(dir));
    dir = parent;
  }
  return path.join(real(dir), ...rest);
}

function isInside(child: string, root: string): boolean {
  const rel = path.relative(root, child);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

export function allowedRoots(profile: string): string[] {
  return [realOfMaybeMissing(dataDir()), real(existingProfileDir(profile))];
}

export interface ResolveOptions {
  /** Required file extensions, lower-case with the dot (".tex"). */
  extensions: string[];
  /** Input files must exist; outputs may not exist yet. */
  mustExist: boolean;
  /** Option name for messages ("--tex"). */
  option: string;
}

export function resolveCvPath(raw: string, profile: string, opts: ResolveOptions): string {
  const resolved = path.resolve(raw);
  if (!opts.extensions.includes(path.extname(resolved).toLowerCase())) {
    throw new CvPathError("INVALID_PATH", `${opts.option} must end with ${opts.extensions.join(" or ")}: ${raw}`, { path: raw });
  }
  const roots = allowedRoots(profile);
  const target = realOfMaybeMissing(resolved);
  if (!roots.some((root) => isInside(target, root))) {
    throw new CvPathError("PATH_NOT_ALLOWED", `${opts.option} must be inside the data dir or profiles/${profile}: ${raw}`, {
      path: raw,
    });
  }
  if (opts.mustExist) {
    let isFile = false;
    try {
      isFile = statSync(target).isFile();
    } catch {
      isFile = false;
    }
    if (!isFile) throw new CvPathError("FILE_NOT_FOUND", `${opts.option} file not found: ${raw}`, { path: raw });
  }
  return target;
}
