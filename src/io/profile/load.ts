import { readFileSync } from "node:fs";
import { type Document, parseDocument } from "yaml";
import { CvSettings, DEFAULT_CV_SETTINGS, PROFILE_SCHEMAS, type ProfileData, type ProfileFileKind, formatIssues } from "@/core/profile/schema";
import { ProfileError } from "@/io/profile/errors";
import { PROFILE_FILES, existingProfileDir, profileFilePath } from "@/io/profile/names";

export interface ProfileIssue {
  /** "profile.yaml", "answers.yaml" or "blacklist.yaml". */
  file: string;
  /** Dotted path inside the file ("salary.USD.net"); "" for the whole file. */
  path: string;
  message: string;
}

export type LoadResult = { ok: true; data: ProfileData } | { ok: false; issues: ProfileIssue[] };

export const PROFILE_FILE_KINDS = Object.keys(PROFILE_FILES) as ProfileFileKind[];

/** Parses YAML text into a Document; syntax errors (including duplicate keys) become one message. */
export function parseYaml(text: string): { doc: Document; error?: string } {
  const doc = parseDocument(text, { prettyErrors: true });
  const problems = [...doc.errors, ...doc.warnings];
  return problems.length > 0 ? { doc, error: problems.map((e) => e.message.trim()).join("\n") } : { doc };
}

export function readProfileText(name: string, file: ProfileFileKind): string {
  const filePath = profileFilePath(name, file);
  try {
    return readFileSync(filePath, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      throw new ProfileError("PROFILE_FILE_MISSING", `${PROFILE_FILES[file]} missing in profile ${name}`, {
        file: PROFILE_FILES[file],
      });
    }
    throw err;
  }
}

/** Validates one file's text. Returns typed data or path-precise issues. */
export function parseProfileFile<K extends ProfileFileKind>(
  file: K,
  text: string,
): { ok: true; data: ProfileData[K] } | { ok: false; issues: ProfileIssue[] } {
  const fileName = PROFILE_FILES[file];
  const { doc, error } = parseYaml(text);
  if (error) return { ok: false, issues: [{ file: fileName, path: "", message: error }] };
  const parsed = PROFILE_SCHEMAS[file].safeParse(doc.toJS() ?? {});
  if (!parsed.success) {
    return { ok: false, issues: formatIssues(parsed.error).map((i) => ({ file: fileName, ...i })) };
  }
  return { ok: true, data: parsed.data as ProfileData[K] };
}

/**
 * Reads profiles/<name>/{profile,answers,blacklist}.yaml. Never touches .env.
 * Throws ProfileError for a bad name or a missing profile folder; file-level problems are issues.
 */
export function loadProfile(name: string): LoadResult {
  existingProfileDir(name);
  const issues: ProfileIssue[] = [];
  const data: Partial<ProfileData> = {};
  for (const file of PROFILE_FILE_KINDS) {
    let text: string;
    try {
      text = readProfileText(name, file);
    } catch (err) {
      if (err instanceof ProfileError && err.code === "PROFILE_FILE_MISSING") {
        issues.push({ file: PROFILE_FILES[file], path: "", message: "file not found" });
        continue;
      }
      throw err;
    }
    const result = parseProfileFile(file, text);
    if (result.ok) (data as Record<ProfileFileKind, unknown>)[file] = result.data;
    else issues.push(...result.issues);
  }
  return issues.length > 0 ? { ok: false, issues } : { ok: true, data: data as ProfileData };
}

/** loadProfile that throws PROFILE_INVALID with the issue list. */
export function loadProfileOrThrow(name: string): ProfileData {
  const result = loadProfile(name);
  if (!result.ok) {
    throw new ProfileError("PROFILE_INVALID", `profile ${name} is invalid: ${formatIssueLines(result.issues).join("; ")}`, {
      issues: result.issues,
    });
  }
  return result.data;
}

export function formatIssueLines(issues: ProfileIssue[]): string[] {
  return issues.map((i) => `${i.file}: ${i.path ? `${i.path}: ` : ""}${i.message}`);
}

/**
 * profile.yaml > cv on its own: a profile that is still being filled in has a CV to show and check
 * before the rest is valid. An unreadable file or value counts as the default; preflight reports it.
 */
export function loadCvSettings(name: string): CvSettings {
  try {
    const raw = parseYaml(readProfileText(name, "profile")).doc.toJS() as { cv?: unknown } | null;
    return CvSettings.catch(DEFAULT_CV_SETTINGS).parse(raw?.cv ?? {});
  } catch (err) {
    if (err instanceof ProfileError && err.code === "PROFILE_FILE_MISSING") return DEFAULT_CV_SETTINGS;
    throw err;
  }
}
