import { realpathSync } from "node:fs";
import path from "node:path";
import { type Db, kvGet, kvSet } from "@/io/db/repo";

/**
 * The last passing `jat cv build` per .tex file, kept in kv (per profile). `app applying` compares
 * both hashes with the files on disk, so neither a CV edited after its build nor a PDF from another
 * .tex is ever sent.
 */

export const CV_BUILD_KV_PREFIX = "cv_build:";

export interface CvBuildRecord {
  /** Real absolute path of the compiled .tex. */
  tex: string;
  /** sha256 (hex) of the compiled .tex content. */
  hash: string;
  pages: number;
  pdf: string | null;
  /** sha256 (hex) of the PDF. Missing in records of older versions: build again. */
  pdf_hash?: string;
  built_at: string;
}

function realOrResolved(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

export function cvBuildKey(texPath: string): string {
  return `${CV_BUILD_KV_PREFIX}${realOrResolved(texPath)}`;
}

export function recordCvBuild(
  db: Db,
  profile: string,
  build: { tex: string; hash: string; pages: number; pdf: string | null; pdf_hash: string },
  now: Date = new Date(),
): CvBuildRecord {
  const record: CvBuildRecord = { ...build, tex: realOrResolved(build.tex), built_at: now.toISOString() };
  kvSet(db, profile, cvBuildKey(build.tex), record, now);
  return record;
}

export function lastCvBuild(db: Db, profile: string, texPath: string): CvBuildRecord | undefined {
  return kvGet<CvBuildRecord>(db, profile, cvBuildKey(texPath))?.value;
}
