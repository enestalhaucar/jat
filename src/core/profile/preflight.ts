import { PROFILE_SCHEMAS, type ProfileData, type ProfileFileKind, formatIssues, isEmailAddress } from "@/core/profile/schema";
import { type PlaceholderFile, isPlaceholder } from "@/core/profile/placeholders";

/**
 * Preflight (RULES §2.1): nothing runs while a required field is missing, empty, zero or still a
 * template value. Pure: the caller reads the files; this module only judges the parsed YAML.
 *
 * The field checks work on the RAW parsed YAML (not the zod output) so an empty value such as
 * `name:` (null) is reported as MISSING next to every other problem instead of aborting on the
 * first type error. Schema issues the field rules do not cover are added as INVALID / MISSING.
 *
 * Extension point: CV (P8) and mail (P10) checks plug in with registerPreflightCheck and are run
 * by runPreflightChecks after the field checks; they return the same issue shape.
 */

// ---------------------------------------------------------------------------------------------
// Result shape

export const PREFLIGHT_CODES = [
  "MISSING",
  "PLACEHOLDER",
  "INVALID",
  "ZERO_SALARY",
  "NO_SITE_ENABLED",
  "THRESHOLD_ORDER",
  "DELAY_ORDER",
  "FILE_MISSING",
  "YAML_ERROR",
  "CHECK_FAILED",
  /** Warning only: experience.years is 0 (valid for a new graduate). */
  "ZERO_EXPERIENCE",
] as const;
/** Built-in codes; registered checks may add their own (e.g. "CV_TOO_MANY_PAGES"). */
export type PreflightCode = (typeof PREFLIGHT_CODES)[number] | (string & {});

export interface PreflightIssue {
  code: PreflightCode;
  /** "profile.yaml", "answers.yaml", "blacklist.yaml", "cv/main.tex", ".env" or "" when not file-bound. */
  file: string;
  /** Dotted path inside the file ("salary.USD.net"); "" for the whole file. */
  path: string;
  /** Turkish, shown as-is on the dashboard. */
  message_tr: string;
}

export interface FieldCheckResult {
  ok: boolean;
  problems: PreflightIssue[];
  warnings: PreflightIssue[];
}

/** The dashboard reads the last result from kv under this key (plan §1.7). */
export const PREFLIGHT_KV_KEY = "preflight";

/** What `jat preflight` prints and caches in kv (key PREFLIGHT_KV_KEY, per profile). */
export interface PreflightReport {
  ok: boolean;
  profile: string;
  problems: PreflightIssue[];
  warnings: PreflightIssue[];
  /** ISO timestamp of the run. */
  checked_at: string;
  /** Checks that ran, "fields" first. */
  checks: string[];
  /** Registered checks skipped with --skip: an ok result did not cover these. */
  skipped: string[];
}

// ---------------------------------------------------------------------------------------------
// Input: parsed YAML per file

export type RawFile =
  | { status: "ok"; value: unknown }
  | { status: "missing" }
  | { status: "yaml_error"; message: string };

export type RawProfileFiles = Record<ProfileFileKind, RawFile>;

export const PROFILE_FILE_NAMES: Record<ProfileFileKind, string> = {
  profile: "profile.yaml",
  answers: "answers.yaml",
  blacklist: "blacklist.yaml",
};

const FILE_KINDS = Object.keys(PROFILE_FILE_NAMES) as ProfileFileKind[];

// ---------------------------------------------------------------------------------------------
// RULES §2.1 required fields, in the table's order

type RuleKind = "text" | "email" | "phone" | "employer" | "list" | "years" | "salary" | "boolean";

interface FieldRule {
  file: PlaceholderFile;
  path: string;
  label: string;
  kind: RuleKind;
}

const SALARY_LABELS = { TRY: "aylık", USD: "yıllık", EUR: "yıllık" } as const;

export const REQUIRED_FIELDS: readonly FieldRule[] = [
  { file: "profile.yaml", path: "name", label: "Ad soyad", kind: "text" },
  { file: "profile.yaml", path: "email", label: "Başvuru e-postası", kind: "email" },
  { file: "profile.yaml", path: "phone", label: "Telefon", kind: "phone" },
  { file: "profile.yaml", path: "city", label: "Şehir", kind: "text" },
  { file: "profile.yaml", path: "current_employer", label: "Şu anki işveren", kind: "employer" },
  { file: "profile.yaml", path: "roles.primary", label: "Hedef roller", kind: "list" },
  { file: "profile.yaml", path: "tech.core", label: "Ana teknolojiler", kind: "list" },
  { file: "profile.yaml", path: "experience.years", label: "Deneyim yılı", kind: "years" },
  { file: "profile.yaml", path: "work_authorization", label: "Çalışma izni olan ülkeler", kind: "list" },
  ...(["TRY", "USD", "EUR"] as const).flatMap((currency) =>
    (["net", "gross"] as const).map(
      (kind): FieldRule => ({
        file: "profile.yaml",
        path: `salary.${currency}.${kind}`,
        label: `Maaş beklentisi ${currency} ${kind === "net" ? "net" : "brüt"} (${SALARY_LABELS[currency]})`,
        kind: "salary",
      }),
    ),
  ),
  { file: "answers.yaml", path: "notice_period", label: "İhbar süresi", kind: "text" },
  { file: "answers.yaml", path: "military_service", label: "Askerlik durumu", kind: "text" },
  { file: "answers.yaml", path: "requires_visa_sponsorship", label: "Vize sponsorluğu gerekiyor mu", kind: "boolean" },
  { file: "answers.yaml", path: "earliest_start_date", label: "En erken başlama tarihi", kind: "text" },
];

/** Optional fields that are only warned about while they hold a template value. */
const OPTIONAL_PLACEHOLDER_FIELDS = [
  { path: "linkedin", label: "LinkedIn adresi" },
  { path: "github", label: "GitHub adresi" },
] as const;

/** `current_employer: none` means "not employed" (RULES §2.1). */
export const NO_EMPLOYER = "none";

const MIN_PHONE_DIGITS = 7;

// ---------------------------------------------------------------------------------------------
// Helpers

function getAt(root: unknown, path: string): unknown {
  let node = root;
  for (const key of path.split(".")) {
    if (node === null || typeof node !== "object" || Array.isArray(node)) return undefined;
    node = (node as Record<string, unknown>)[key];
  }
  return node;
}

function isBlankText(value: unknown): boolean {
  return value === null || value === undefined || (typeof value === "string" && value.trim() === "");
}

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function where(file: string, path: string): string {
  return path ? `${file} > ${path}` : file;
}

function issue(code: PreflightCode, file: string, path: string, message_tr: string): PreflightIssue {
  return { code, file, path, message_tr };
}

function missing(file: string, path: string, label: string, hint = ""): PreflightIssue {
  return issue("MISSING", file, path, `${label} boş (${where(file, path)}). Doldurulması zorunlu.${hint}`);
}

function placeholder(file: string, path: string, label: string, value: string): PreflightIssue {
  return issue("PLACEHOLDER", file, path, `${label} hâlâ şablondaki örnek değer: "${value}" (${where(file, path)}). Kendi bilginle değiştir.`);
}

/** True when `a` and `b` are the same path or one contains the other ("salary" ⊃ "salary.TRY.net"). */
function pathsOverlap(a: string, b: string): boolean {
  return a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`);
}

/**
 * Drops schema issues a MISSING field problem already explains: `name:` is one MISSING, not also
 * "expected string, received null"; `salary:` empty is six MISSING lines, not also "salary: null".
 * Other schema issues (an unknown key next to a missing field, a wrong type) are kept.
 */
function isExplained(schemaIssue: PreflightIssue, missingPaths: string[]): boolean {
  return missingPaths.some(
    (m) =>
      m === schemaIssue.path ||
      schemaIssue.path.startsWith(`${m}.`) || // inside a blank value, e.g. the "" in `work_authorization: [""]`
      (schemaIssue.code === "MISSING" && pathsOverlap(m, schemaIssue.path)),
  );
}

// ---------------------------------------------------------------------------------------------
// Field checks

function checkRule(rule: FieldRule, root: unknown, out: FieldCheckResult): void {
  const { file, path, label, kind } = rule;
  const value = getAt(root, path);

  // Absent, `key:` (null) and whitespace-only are all "missing", whatever the expected type.
  const blank = isBlankText(value) || (kind === "list" && Array.isArray(value) && value.every(isBlankText));
  if (blank) {
    const hint =
      kind === "employer"
        ? ` Çalışmıyorsan "${NO_EMPLOYER}" yaz.`
        : kind === "list"
          ? " En az 1 değer gerekli."
          : kind === "boolean"
            ? " true veya false yaz."
            : "";
    out.problems.push(missing(file, path, label, hint));
    return;
  }

  switch (kind) {
    case "text":
    case "email":
    case "phone":
    case "employer": {
      if (typeof value !== "string") return; // wrong type: reported by the schema as INVALID
      if (isPlaceholder(file, path, value)) {
        out.problems.push(placeholder(file, path, label, value));
        return;
      }
      if (kind === "email" && !isEmailAddress(value.trim())) {
        out.problems.push(issue("INVALID", file, path, `${label} geçerli bir e-posta adresi değil (${where(file, path)}).`));
      }
      if (kind === "phone" && (value.match(/\d/g)?.length ?? 0) < MIN_PHONE_DIGITS) {
        out.problems.push(
          issue("INVALID", file, path, `${label} en az ${MIN_PHONE_DIGITS} rakam içermeli (${where(file, path)}).`),
        );
      }
      return;
    }
    case "years":
      if (value === 0) {
        out.warnings.push(issue("ZERO_EXPERIENCE", file, path, `${label} 0 (${where(file, path)}). Doğruysa sorun yok.`));
      }
      return;
    case "salary":
      if (value === 0) {
        out.problems.push(issue("ZERO_SALARY", file, path, `${label} 0 olamaz (${where(file, path)}). Gerçek beklentini yaz.`));
      }
      return;
    case "list":
    case "boolean":
      return; // wrong types are reported by the schema as INVALID
  }
}

function checkProfileRelations(root: unknown, out: FieldCheckResult): void {
  const file: PlaceholderFile = "profile.yaml";

  const sites = getAt(root, "sites");
  if (isBlankText(sites)) {
    out.problems.push(missing(file, "sites", "Siteler", " En az 1 site açık olmalı."));
  } else if (typeof sites === "object" && sites !== null && !Array.isArray(sites) && !Object.values(sites).some((on) => on === true)) {
    out.problems.push(issue("NO_SITE_ENABLED", file, "sites", `Hiçbir site açık değil (${where(file, "sites")}). En az 1 siteyi true yap.`));
  }

  const auto = getAt(root, "thresholds.auto_apply");
  const review = getAt(root, "thresholds.review");
  if (isNumber(auto) && isNumber(review) && review > auto) {
    out.problems.push(
      issue(
        "THRESHOLD_ORDER",
        file,
        "thresholds",
        `Kuyruk eşiği (review: ${review}) otomatik başvuru eşiğinden (auto_apply: ${auto}) büyük olamaz (${where(file, "thresholds")}).`,
      ),
    );
  }

  for (const path of ["limits.same_site_delay_minutes", "linkedin_easy_apply.delay_minutes"]) {
    const delay = getAt(root, path);
    if (!Array.isArray(delay) || delay.length !== 2 || !isNumber(delay[0]) || !isNumber(delay[1]) || delay[0] <= delay[1]) continue;
    out.problems.push(
      issue("DELAY_ORDER", file, path, `Bekleme süresinde en az (${delay[0]}) en fazladan (${delay[1]}) büyük olamaz (${where(file, path)}).`),
    );
  }

  for (const { path, label } of OPTIONAL_PLACEHOLDER_FIELDS) {
    const value = getAt(root, path);
    if (typeof value === "string" && isPlaceholder(file, path, value)) {
      out.warnings.push(
        issue("PLACEHOLDER", file, path, `${label} hâlâ şablondaki örnek değer: "${value}" (${where(file, path)}). Değiştir ya da boş bırak.`),
      );
    }
  }
}

/** Schema (type/shape) issues → MISSING for empty values, INVALID otherwise. */
function schemaIssues(kind: ProfileFileKind, value: unknown): PreflightIssue[] {
  const file = PROFILE_FILE_NAMES[kind];
  const parsed = PROFILE_SCHEMAS[kind].safeParse(value ?? {});
  if (parsed.success) return [];
  return formatIssues(parsed.error).map(({ path, message }) =>
    message === "Required" || /received null$/i.test(message)
      ? issue("MISSING", file, path, `${where(file, path)} boş. Doldurulması zorunlu.`)
      : issue("INVALID", file, path, `${where(file, path)} geçersiz: ${message}.`),
  );
}

/**
 * Checks every RULES §2.1 profile/answers field plus the files' schemas and lists every problem at
 * once. `ok` is true only when there are no problems (warnings never block).
 */
export function checkProfileFields(files: RawProfileFiles): FieldCheckResult {
  const out: FieldCheckResult = { ok: false, problems: [], warnings: [] };

  for (const kind of FILE_KINDS) {
    const raw = files[kind];
    const file = PROFILE_FILE_NAMES[kind];
    if (raw.status === "missing") {
      out.problems.push(issue("FILE_MISSING", file, "", `${file} bulunamadı. Şablondan (profiles/example) kopyala.`));
      continue;
    }
    if (raw.status === "yaml_error") {
      out.problems.push(issue("YAML_ERROR", file, "", `${file} okunamadı (YAML hatası): ${raw.message}`));
      continue;
    }

    const fieldOut: FieldCheckResult = { ok: false, problems: [], warnings: [] };
    for (const rule of REQUIRED_FIELDS) if (rule.file === file) checkRule(rule, raw.value, fieldOut);
    if (kind === "profile") checkProfileRelations(raw.value, fieldOut);

    const missingPaths = fieldOut.problems.filter((p) => p.code === "MISSING").map((p) => p.path);
    const extra = schemaIssues(kind, raw.value).filter((s) => !isExplained(s, missingPaths));
    out.problems.push(...fieldOut.problems, ...extra);
    out.warnings.push(...fieldOut.warnings);
  }

  out.ok = out.problems.length === 0;
  return out;
}

/** Typed data for registered checks, or undefined while any file is missing or invalid. */
export function typedProfileData(files: RawProfileFiles): ProfileData | undefined {
  const data: Partial<Record<ProfileFileKind, unknown>> = {};
  for (const kind of FILE_KINDS) {
    const raw = files[kind];
    if (raw.status !== "ok") return undefined;
    const parsed = PROFILE_SCHEMAS[kind].safeParse(raw.value ?? {});
    if (!parsed.success) return undefined;
    data[kind] = parsed.data;
  }
  return data as ProfileData;
}

// ---------------------------------------------------------------------------------------------
// Extension point: CV (P8), mail (P10)

export interface PreflightContext {
  profile: string;
  /** Parsed profile; undefined while the field checks found a missing or invalid file. */
  data: ProfileData | undefined;
  now: Date;
}

export interface PreflightCheckResult {
  problems: PreflightIssue[];
  warnings?: PreflightIssue[];
}

export type PreflightCheck = (ctx: PreflightContext) => PreflightCheckResult | Promise<PreflightCheckResult>;

/** Name of the built-in field checks; cannot be registered or skipped. */
export const FIELDS_CHECK = "fields";
const CHECK_NAME_RE = /^[a-z][a-z0-9_-]*$/;
const registry = new Map<string, PreflightCheck>();

/**
 * Adds a named check (e.g. "cv", "mail") that every `jat preflight` runs after the field checks,
 * unless the caller skips it by name. Throws on a bad or duplicate name.
 */
export function registerPreflightCheck(name: string, check: PreflightCheck): void {
  if (!CHECK_NAME_RE.test(name) || name === FIELDS_CHECK) throw new Error(`invalid preflight check name ${JSON.stringify(name)}`);
  if (registry.has(name)) throw new Error(`preflight check ${JSON.stringify(name)} is already registered`);
  registry.set(name, check);
}

/** Test helper; returns whether the check existed. */
export function unregisterPreflightCheck(name: string): boolean {
  return registry.delete(name);
}

export function registeredPreflightChecks(): ReadonlyMap<string, PreflightCheck> {
  return registry;
}

export interface PreflightRun extends FieldCheckResult {
  /** Checks that ran, "fields" first. */
  checks: string[];
  /** Registered checks the caller skipped (a cached result must say what it did not check). */
  skipped: string[];
}

const MAX_ERROR_CHARS = 300;

/**
 * Field checks + every registered check (in parallel). A check that throws becomes one
 * CHECK_FAILED problem instead of hiding the rest. Unknown names in `skip` are ignored.
 */
export async function runPreflightChecks(
  files: RawProfileFiles,
  opts: { profile: string; now: Date; skip?: Iterable<string>; checks?: ReadonlyMap<string, PreflightCheck> },
): Promise<PreflightRun> {
  const fields = checkProfileFields(files);
  const skip = new Set(opts.skip ?? []);
  const all = [...(opts.checks ?? registry)];
  const toRun = all.filter(([name]) => !skip.has(name));
  const ctx: PreflightContext = { profile: opts.profile, data: typedProfileData(files), now: opts.now };

  const results = await Promise.all(
    toRun.map(async ([name, check]): Promise<PreflightCheckResult> => {
      try {
        const r = await check(ctx);
        return { problems: r.problems, warnings: r.warnings ?? [] };
      } catch (err) {
        const detail = (err instanceof Error ? err.message : String(err)).slice(0, MAX_ERROR_CHARS);
        return { problems: [issue("CHECK_FAILED", "", "", `"${name}" kontrolü çalışamadı: ${detail}`)] };
      }
    }),
  );

  const problems = [...fields.problems, ...results.flatMap((r) => r.problems)];
  const warnings = [...fields.warnings, ...results.flatMap((r) => r.warnings ?? [])];
  return {
    ok: problems.length === 0,
    problems,
    warnings,
    checks: [FIELDS_CHECK, ...toRun.map(([name]) => name)],
    skipped: all.filter(([name]) => skip.has(name)).map(([name]) => name),
  };
}
