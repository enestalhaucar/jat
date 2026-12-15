import { randomUUID } from "node:crypto";
import { open, readFile, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { Document } from "yaml";
import { PROFILE_SCHEMAS, type ProfileData, type ProfileFileKind, formatIssues } from "@/core/profile/schema";
import { ProfileError } from "@/io/profile/errors";
import { parseYaml } from "@/io/profile/load";
import { type LockOptions, withLock } from "@/io/profile/lock";
import { PROFILE_FILES, existingProfileDir } from "@/io/profile/names";
import { renderEdited } from "@/io/profile/render";

/**
 * The ONLY writer of profile YAML (plan §1.4). The CLI and the dashboard may write at the same time:
 *
 *   lock profiles/<name>/.lock → re-read the file inside the lock → mutate the yaml Document →
 *   validate with zod (invalid → nothing written) → temp file in the same dir → fsync → rename.
 *
 * Comments and key order survive (see render.ts). When the data does not change, nothing is written.
 */

export interface UpdateResult<K extends ProfileFileKind, R> {
  /** False when the mutation left the data as it was; the file was not rewritten. */
  changed: boolean;
  /** Whatever mutate returned (e.g. "added" / "exists"). */
  result: R;
  /** The validated file contents after the update. */
  data: ProfileData[K];
}

export interface UpdateOptions {
  lock?: LockOptions;
}

export async function updateProfileFile<K extends ProfileFileKind, R>(
  name: string,
  file: K,
  mutate: (doc: Document) => R,
  opts: UpdateOptions = {},
): Promise<UpdateResult<K, R>> {
  const dir = existingProfileDir(name);
  const fileName = PROFILE_FILES[file];
  const filePath = path.join(dir, fileName);

  return withLock(
    dir,
    async (lock) => {
      let text: string;
      let mode: number;
      try {
        text = await readFile(filePath, "utf8");
        mode = (await stat(filePath)).mode & 0o777;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") {
          throw new ProfileError("PROFILE_FILE_MISSING", `${fileName} missing in profile ${name}`, { file: fileName });
        }
        throw err;
      }

      const { doc, error } = parseYaml(text);
      if (error) {
        throw new ProfileError("YAML_PARSE_ERROR", `${fileName} is not valid YAML: ${error}`, { file: fileName });
      }
      const before = doc.toJS() as unknown;
      const result = mutate(doc);
      const after = doc.toJS() as unknown;

      const parsed = PROFILE_SCHEMAS[file].safeParse(after ?? {});
      if (!parsed.success) {
        const issues = formatIssues(parsed.error).map((i) => ({ file: fileName, ...i }));
        throw new ProfileError(
          "VALIDATION_FAILED",
          `${fileName} not written: ${issues.map((i) => `${i.path ? `${i.path}: ` : ""}${i.message}`).join("; ")}`,
          { file: fileName, issues },
        );
      }
      const data = parsed.data as ProfileData[K];
      if (isDeepStrictEqual(before, after)) return { changed: false, result, data };

      const output = renderEdited(text, doc);
      if (!(await lock.stillHeld())) {
        throw new ProfileError("LOCK_LOST", `lock on profile ${name} was taken over; ${fileName} not written`);
      }
      await writeAtomic(filePath, output, mode);
      return { changed: true, result, data };
    },
    opts.lock,
  );
}

/** Temp file next to the target, fsync, rename, then fsync the directory (best effort). */
export async function writeAtomic(filePath: string, content: string | Uint8Array, mode = 0o644): Promise<void> {
  const dir = path.dirname(filePath);
  const tmp = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`);
  const handle = await open(tmp, "wx", mode);
  try {
    try {
      await handle.writeFile(content, "utf8"); // the encoding only applies to strings
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(tmp, filePath);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
  try {
    const dh = await open(dir, "r");
    try {
      await dh.sync();
    } finally {
      await dh.close();
    }
  } catch {
    // directory fsync is not supported everywhere; the rename itself is already atomic
  }
}
