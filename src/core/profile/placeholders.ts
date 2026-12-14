/**
 * Template values shipped in profiles/example (RULES §2.1: a required field that still carries the
 * template's example value blocks every run).
 *
 * Only values that cannot belong to a real person are listed: the example's city, roles, tech,
 * answers etc. are plausible real choices ("İstanbul", "1 ay") and are therefore NOT placeholders.
 * Template salaries are 0 and are caught by the ZERO_SALARY rule instead.
 *
 * Kept in sync with profiles/example by placeholders.test.ts: every entry's path must hold one of
 * its values in the example, so editing the example without updating this list fails the suite.
 */

export type PlaceholderFile = "profile.yaml" | "answers.yaml";

export interface Placeholder {
  file: PlaceholderFile;
  /** Dotted path inside the file. */
  path: string;
  /** Template values, compared after normalizeForPlaceholder. */
  values: readonly string[];
  /** Extra shapes that only a template can have (e.g. "5xx" digits in a phone number). */
  patterns?: readonly RegExp[];
  /** Required fields block the run ("problem"); optional ones are only reported ("warning"). */
  severity: "problem" | "warning";
}

export const PLACEHOLDERS: readonly Placeholder[] = [
  { file: "profile.yaml", path: "name", values: ["Ad Soyad"], severity: "problem" },
  { file: "profile.yaml", path: "email", values: ["adsoyad.jobs@gmail.com"], patterns: [/^adsoyad[.@]/i], severity: "problem" },
  // An x glued to a digit or another x ("5xx", "xxx") is a template mask; "ext 12" is not.
  { file: "profile.yaml", path: "phone", values: ["+90 5xx xxx xx xx"], patterns: [/\dx|x\d|xx/i], severity: "problem" },
  { file: "profile.yaml", path: "current_employer", values: ["Şu Anki Şirket A.Ş."], severity: "problem" },
  { file: "profile.yaml", path: "linkedin", values: ["https://www.linkedin.com/in/ornek"], severity: "warning" },
  { file: "profile.yaml", path: "github", values: ["https://github.com/ornek"], severity: "warning" },
];

/** Trim, NFC, collapse inner whitespace, Turkish-aware lower case. */
export function normalizeForPlaceholder(value: string): string {
  return value.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleLowerCase("tr");
}

export function placeholderFor(file: PlaceholderFile, path: string): Placeholder | undefined {
  return PLACEHOLDERS.find((p) => p.file === file && p.path === path);
}

/** True when `value` at `file`/`path` is still the template's example value. */
export function isPlaceholder(file: PlaceholderFile, path: string, value: unknown): boolean {
  if (typeof value !== "string") return false;
  const entry = placeholderFor(file, path);
  if (!entry) return false;
  const normalized = normalizeForPlaceholder(value);
  if (entry.values.some((v) => normalizeForPlaceholder(v) === normalized)) return true;
  return (entry.patterns ?? []).some((re) => re.test(value.trim()));
}
