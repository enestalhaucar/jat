import { isDeepStrictEqual } from "node:util";
import type { Document } from "yaml";
import {
  FIELDS_CHECK,
  PREFLIGHT_KV_KEY,
  PROFILE_FILE_NAMES,
  checkProfileFields,
  type PreflightIssue,
  type PreflightReport,
  type RawFile,
  type RawProfileFiles,
} from "@/core/profile/preflight";
import { APPLY_LANGUAGES, PROFILE_SCHEMAS, REMOTE_MODES, SITE_KEYS, isEmailAddress, type Answers, type Profile } from "@/core/profile/schema";
import { getDb } from "@/io/db/client";
import { kvDelete, kvGet, kvSet, type Db } from "@/io/db/repo";
import { addJob, addToStringList, foldText, parsePath, removeFromStringList, removeJob, setAtPath } from "@/io/profile/edit";
import { ProfileError } from "@/io/profile/errors";
import { PROFILE_FILE_KINDS, loadProfile, parseYaml, readProfileText } from "@/io/profile/load";
import { existingProfileDir } from "@/io/profile/names";
import { updateProfileFile } from "@/io/profile/save";

/**
 * Dashboard settings form (P17): FormData → partial update → the existing locked writer.
 *
 * Input names are the dotted YAML paths (`salary.USD.net`); answers.yaml fields are prefixed
 * `answers.`. Checkboxes are absent when off, so the form always posts the whole page.
 */

export type FormValues = Record<string, string[]>;

type Kind = "text" | "optional" | "list" | "emails" | "countries" | "number" | "int" | "money" | "bool" | "enum" | "multi";

interface FieldSpec {
  name: string;
  kind: Kind;
  label: string;
  max?: number;
  options?: readonly string[];
}

const ANSWERS_PREFIX = "answers.";

export const PROFILE_FIELDS: readonly FieldSpec[] = [
  { name: "name", kind: "text", label: "Ad soyad" },
  // `email` is not here: the mailbox card saves it together with the mailbox it belongs to.
  { name: "email_aliases", kind: "emails", label: "Diğer e-posta adreslerin" },
  { name: "phone", kind: "text", label: "Telefon" },
  { name: "city", kind: "text", label: "Şehir" },
  { name: "linkedin", kind: "optional", label: "LinkedIn" },
  { name: "github", kind: "optional", label: "GitHub" },
  { name: "current_employer", kind: "text", label: "Şu anki işveren" },
  { name: "roles.primary", kind: "list", label: "Birincil roller" },
  { name: "roles.secondary", kind: "list", label: "İkincil roller" },
  { name: "roles.excluded", kind: "list", label: "Hariç tutulan roller" },
  { name: "tech.core", kind: "list", label: "Ana teknolojiler" },
  { name: "tech.familiar", kind: "list", label: "Tanıdık teknolojiler" },
  { name: "experience.years", kind: "number", label: "Deneyim yılı", max: 80 },
  { name: "experience.stretch_up", kind: "int", label: "Yukarı esneme (yıl)", max: 80 },
  { name: "experience.stretch_down", kind: "int", label: "Aşağı esneme (yıl)", max: 80 },
  { name: "location.remote", kind: "enum", label: "Uzaktan çalışma", options: REMOTE_MODES },
  { name: "location.onsite_countries", kind: "countries", label: "Ofis ülkeleri" },
  { name: "location.onsite_cities", kind: "list", label: "Ofis şehirleri" },
  { name: "location.relocation", kind: "bool", label: "Taşınma" },
  { name: "location.timezone_max_offset", kind: "number", label: "Saat dilimi farkı (saat)", max: 24 },
  { name: "work_authorization", kind: "countries", label: "Çalışma izni olan ülkeler" },
  { name: "languages.apply_in", kind: "multi", label: "Başvuru dilleri", options: APPLY_LANGUAGES },
  { name: "salary.TRY.net", kind: "money", label: "TRY net (aylık)" },
  { name: "salary.TRY.gross", kind: "money", label: "TRY brüt (aylık)" },
  { name: "salary.USD.net", kind: "money", label: "USD net (yıllık)" },
  { name: "salary.USD.gross", kind: "money", label: "USD brüt (yıllık)" },
  { name: "salary.EUR.net", kind: "money", label: "EUR net (yıllık)" },
  { name: "salary.EUR.gross", kind: "money", label: "EUR brüt (yıllık)" },
  ...SITE_KEYS.map((key): FieldSpec => ({ name: `sites.${key}`, kind: "bool", label: key })),
  { name: "linkedin_easy_apply.enabled", kind: "bool", label: "LinkedIn Easy Apply" },
  { name: "linkedin_easy_apply.delay_minutes.0", kind: "number", label: "LinkedIn'de bekleme en az (dk)" },
  { name: "linkedin_easy_apply.delay_minutes.1", kind: "number", label: "LinkedIn'de bekleme en fazla (dk)" },
  { name: "thresholds.auto_apply", kind: "int", label: "Otomatik başvuru eşiği", max: 100 },
  { name: "thresholds.review", kind: "int", label: "Kuyruk eşiği", max: 100 },
  { name: "limits.daily_total", kind: "int", label: "Günlük toplam" },
  { name: "limits.per_site_per_day.linkedin", kind: "int", label: "LinkedIn günlük" },
  { name: "limits.per_site_per_day.default", kind: "int", label: "Diğer siteler günlük" },
  { name: "limits.per_company_per_day", kind: "int", label: "Şirket başına günlük" },
  { name: "limits.same_site_delay_minutes.0", kind: "number", label: "Bekleme en az (dk)" },
  { name: "limits.same_site_delay_minutes.1", kind: "number", label: "Bekleme en fazla (dk)" },
];

export const ANSWER_FIELDS: readonly FieldSpec[] = [
  { name: `${ANSWERS_PREFIX}notice_period`, kind: "text", label: "İhbar süresi" },
  { name: `${ANSWERS_PREFIX}military_service`, kind: "text", label: "Askerlik durumu" },
  { name: `${ANSWERS_PREFIX}requires_visa_sponsorship`, kind: "bool", label: "Vize sponsorluğu gerekiyor" },
  { name: `${ANSWERS_PREFIX}earliest_start_date`, kind: "text", label: "En erken başlama tarihi" },
  { name: `${ANSWERS_PREFIX}willing_to_relocate`, kind: "bool", label: "Taşınmaya açık" },
  { name: `${ANSWERS_PREFIX}driving_license`, kind: "optional", label: "Ehliyet" },
];

const ALL_FIELDS = [...PROFILE_FIELDS, ...ANSWER_FIELDS];

// ---------------------------------------------------------------------------------------------
// Parsing

/** "a, b\nc" → ["a","b","c"]; blanks dropped, duplicates (case-insensitive) dropped. */
export function parseList(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,\n\r]+/)) {
    const item = part.trim();
    const key = foldText(item);
    if (item === "" || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/** "4 saat", "2+", "3 yıl" → the number people mean. */
const UNIT_SUFFIX = /\s*(?:\+|saat|sa|yıl|yil|sene|dakika|dk|gün|gun|adet|puan)$/iu;

export function parseNumberField(raw: string, spec: { int?: boolean; max?: number }): { value: number } | { error: string } {
  const s = raw.trim().replace(UNIT_SUFFIX, "").replace(UNIT_SUFFIX, "").replace(",", ".");
  if (s === "") return { error: "Sayı gerekli" };
  if (s.startsWith("-") && /^-\d/.test(s)) return { error: "Negatif olamaz" };
  if (!/^\d+(\.\d+)?$/.test(s)) return { error: "Geçerli bir sayı değil" };
  const n = Number(s);
  if (!Number.isFinite(n)) return { error: "Geçerli bir sayı değil" };
  if (spec.int && !Number.isInteger(n)) return { error: "Tam sayı olmalı" };
  if (spec.max !== undefined && n > spec.max) return { error: `En fazla ${spec.max} olabilir` };
  return { value: n };
}

const CURRENCY_MARK = /₺|\$|€|\b(?:tl|try|usd|eur|euro|dolar)\b/giu;

/**
 * A salary. Dots and commas between groups of three digits are thousands separators ("150.000" is
 * 150 thousand, never 150): a misread here would be sent to employers.
 */
export function parseMoneyField(raw: string): { value: number } | { error: string } {
  const s = raw.replace(CURRENCY_MARK, "").replace(/[\s\u00a0']/g, "");
  if (s === "") return { error: "Sayı gerekli" };
  if (s.startsWith("-")) return { error: "Negatif olamaz" };
  if (/^\d+$/.test(s)) return { value: Number(s) };
  const grouped = /^(\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.exec(s) ?? /^(\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.exec(s);
  if (grouped?.[1]) return { value: Number(grouped[1].replace(/[.,]/g, "")) };
  return { error: "Rakamla yaz, örn. 150000 veya 150.000" };
}

export interface Update {
  path: string;
  value: unknown;
}

export interface ParsedSettings {
  /** What the form posted, to re-render it as typed (also on errors). */
  values: FormValues;
  profile: Update[];
  answers: Update[];
  /** Field name (dotted path) → Turkish message. */
  errors: Record<string, string>;
}

/** Hidden input: the values the page was rendered with, as JSON. */
export const INITIAL_INPUT = "__initial";

const normalized = (v: readonly string[]) => v.map((s) => s.replace(/\r\n?/g, "\n").trim());

/**
 * Fields the owner did not touch are not written: /jat-setup or the CLI may have filled them while
 * this page was open, and an old page must not blank them again.
 */
function untouched(fd: FormData): (name: string, raw: string[]) => boolean {
  const json = fd.get(INITIAL_INPUT);
  let initial: FormValues = {};
  try {
    if (typeof json === "string") initial = JSON.parse(json) as FormValues;
  } catch {
    initial = {};
  }
  return (name, raw) => {
    const before = initial[name];
    return Array.isArray(before) && isDeepStrictEqual(normalized(before), normalized(raw));
  };
}

export function parseSettingsForm(fd: FormData): ParsedSettings {
  const same = untouched(fd);
  const values: FormValues = {};
  const profile: Update[] = [];
  const answers: Update[] = [];
  const errors: Record<string, string> = {};

  for (const spec of ALL_FIELDS) {
    const raw = fd.getAll(spec.name).filter((v): v is string => typeof v === "string");
    values[spec.name] = raw;
    if (same(spec.name, raw)) continue;
    const first = raw[0] ?? "";
    const isAnswer = spec.name.startsWith(ANSWERS_PREFIX);
    const path = isAnswer ? spec.name.slice(ANSWERS_PREFIX.length) : spec.name;
    let value: unknown;

    switch (spec.kind) {
      case "text":
        value = first.trim();
        break;
      case "optional":
        value = first.trim();
        break;
      case "list":
        value = parseList(first);
        break;
      case "emails": {
        const list = parseList(first).map((a) => a.toLowerCase());
        const bad = list.find((a) => !isEmailAddress(a));
        if (bad) {
          errors[spec.name] = `"${bad}" bir e-posta adresi değil`;
          continue;
        }
        value = list;
        break;
      }
      case "countries": {
        const list = parseList(first).map((c) => c.toUpperCase());
        const bad = list.find((c) => !/^[A-Z]{2}$/.test(c));
        if (bad) {
          errors[spec.name] = `"${bad}" 2 harfli ülke kodu değil (örn. TR, DE)`;
          continue;
        }
        value = list;
        break;
      }
      case "number":
      case "int":
      case "money": {
        // Left blank: the stored value stays. One empty box must not block the rest of the page.
        if (first.trim() === "") continue;
        const r = spec.kind === "money" ? parseMoneyField(first) : parseNumberField(first, { int: spec.kind === "int", max: spec.max });
        if ("error" in r) {
          errors[spec.name] = r.error;
          continue;
        }
        value = r.value;
        break;
      }
      case "bool":
        value = raw.length > 0;
        break;
      case "enum":
        if (!spec.options?.includes(first)) {
          errors[spec.name] = `Seçenekler: ${spec.options?.join(", ")}`;
          continue;
        }
        value = first;
        break;
      case "multi": {
        const picked = raw.filter((v) => spec.options?.includes(v));
        value = [...new Set(picked)];
        break;
      }
    }
    (isAnswer ? answers : profile).push({ path, value });
  }
  return { values, profile, answers, errors };
}

// ---------------------------------------------------------------------------------------------
// Form values from the files

function getAt(root: unknown, path: string): unknown {
  let node = root;
  for (const key of path.split(".")) {
    if (node === null || typeof node !== "object") return undefined;
    node = (node as Record<string, unknown>)[key];
  }
  return node;
}

function textOf(v: unknown): string[] {
  if (typeof v === "string") return [v];
  if (typeof v === "number") return [String(v)];
  return [""];
}

/** Current file values in the shape the form posts. */
export function toFormValues(profile: Profile, answers: Answers): FormValues {
  const out: FormValues = {};
  for (const spec of ALL_FIELDS) {
    const isAnswer = spec.name.startsWith(ANSWERS_PREFIX);
    const v = isAnswer ? getAt(answers, spec.name.slice(ANSWERS_PREFIX.length)) : getAt(profile, spec.name);
    switch (spec.kind) {
      case "list":
      case "emails":
      case "countries":
        out[spec.name] = [Array.isArray(v) ? v.join("\n") : ""];
        break;
      case "bool":
        out[spec.name] = v === true ? ["on"] : [];
        break;
      case "multi":
        out[spec.name] = Array.isArray(v) ? v.map(String) : [];
        break;
      default:
        out[spec.name] = textOf(v);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Saving

function applyUpdates(doc: Document, kind: "profile" | "answers", updates: Update[]): void {
  const current = doc.toJS() as unknown;
  // Keys an older file does not have count with their default, which the page showed.
  const parsed = PROFILE_SCHEMAS[kind].safeParse(current);
  const effective: unknown = parsed.success ? parsed.data : current;
  for (const { path, value } of updates) {
    const now = getAt(current, path) ?? getAt(effective, path);
    if (isDeepStrictEqual(now, value)) continue;
    const empty = value === "" || (Array.isArray(value) && value.length === 0);
    if (empty && (now === null || now === undefined)) continue; // an empty optional stays as it is
    const [, list] = /^(.+)\.\d+$/.exec(path) ?? [];
    // One entry of a pair that is only there as a default: the pair is written first.
    if (list && !doc.hasIn(parsePath(list))) setAtPath(doc, parsePath(list), getAt(effective, list));
    setAtPath(doc, parsePath(path), value);
  }
}

/** Turkish label of a form field, for messages that name it. */
export function fieldLabel(name: string): string {
  return ALL_FIELDS.find((f) => f.name === name)?.label ?? name;
}

export interface SettingsState {
  /** `partial`: the valid fields were written, the ones in `errors` were not. */
  status: "idle" | "saved" | "partial" | "error";
  errors: Record<string, string>;
  /** The fields in `errors` with their labels, in page order. */
  failed?: { name: string; label: string; message: string }[];
  /** Form-level message (e.g. lock timeout). */
  message?: string;
  values?: FormValues;
}

function failedFields(errors: Record<string, string>): { name: string; label: string; message: string }[] {
  const order = ALL_FIELDS.map((f) => f.name);
  const at = (n: string) => (order.indexOf(n) === -1 ? order.length : order.indexOf(n));
  return Object.entries(errors)
    .sort(([a], [b]) => at(a) - at(b))
    .map(([name, message]) => ({ name, label: fieldLabel(name), message }));
}

/** What the page shows after a save: the files' values, with rejected entries kept as typed. */
function valuesAfterSave(name: string, typed: FormValues, errors: Record<string, string>): FormValues {
  const loaded = loadProfile(name);
  if (!loaded.ok) return typed;
  const stored = toFormValues(loaded.data.profile, loaded.data.answers);
  for (const field of Object.keys(errors)) if (typed[field]) stored[field] = typed[field];
  return stored;
}

function issueErrors(err: ProfileError, prefix: string): Record<string, string> {
  const issues = (err.details?.issues ?? []) as { path: string; message: string }[];
  const out: Record<string, string> = {};
  for (const i of issues) out[`${prefix}${i.path}`] = i.message;
  return out;
}

export async function saveSettings(name: string, fd: FormData, opts: { db?: Db; now?: Date } = {}): Promise<SettingsState> {
  const parsed = parseSettingsForm(fd);
  try {
    await updateProfileFile(name, "profile", (doc) => applyUpdates(doc, "profile", parsed.profile));
    await updateProfileFile(name, "answers", (doc) => applyUpdates(doc, "answers", parsed.answers));
  } catch (err) {
    if (err instanceof ProfileError) {
      const errors = err.code === "VALIDATION_FAILED" ? issueErrors(err, err.details?.file === "answers.yaml" ? ANSWERS_PREFIX : "") : {};
      return {
        status: "error",
        errors: { ...parsed.errors, ...errors },
        failed: failedFields({ ...parsed.errors, ...errors }),
        message: Object.keys(errors).length > 0 ? undefined : err.message,
        values: parsed.values,
      };
    }
    throw err;
  }
  refreshFieldChecks(name, opts);
  const values = valuesAfterSave(name, parsed.values, parsed.errors);
  if (Object.keys(parsed.errors).length > 0) {
    return { status: "partial", errors: parsed.errors, failed: failedFields(parsed.errors), values };
  }
  return { status: "saved", errors: {}, values };
}

// ---------------------------------------------------------------------------------------------
// Preflight cache

export function readRawFiles(name: string): RawProfileFiles {
  existingProfileDir(name);
  const read = (kind: (typeof PROFILE_FILE_KINDS)[number]): RawFile => {
    let text: string;
    try {
      text = readProfileText(name, kind);
    } catch (err) {
      if (err instanceof ProfileError && err.code === "PROFILE_FILE_MISSING") return { status: "missing" };
      throw err;
    }
    const { doc, error } = parseYaml(text);
    return error ? { status: "yaml_error", message: error } : { status: "ok", value: doc.toJS() };
  };
  return Object.fromEntries(PROFILE_FILE_KINDS.map((kind) => [kind, read(kind)])) as RawProfileFiles;
}

const FIELD_FILES = new Set(Object.values(PROFILE_FILE_NAMES));

export type RefreshedReport = PreflightReport & {
  fields_refreshed?: true;
  /** When the form last re-ran the field checks; `checked_at` stays the time of the real preflight. */
  fields_checked_at?: string;
};

/** A report this form made up on its own: no real preflight (cv, mail) is behind it. */
function isFormOnly(report: RefreshedReport): boolean {
  return report.fields_refreshed === true && report.skipped.length === 0 && report.checks.every((c) => c === FIELDS_CHECK);
}

/**
 * Recomputes the FIELD checks only and updates the cached preflight report. Problems of other
 * checks (cv, mail), the `checks` / `skipped` lists and `checked_at` of the last real preflight are
 * kept: saving a form checks neither the CV nor the mailbox, so it must not make them look fresh to
 * `run start`. Without a real preflight a green result is NOT cached: it would say "ready" without
 * cv/mail ever running.
 */
export function refreshFieldChecks(name: string, opts: { db?: Db; now?: Date } = {}): RefreshedReport | undefined {
  const now = opts.now ?? new Date();
  const db = opts.db ?? getDb();
  const fields = checkProfileFields(readRawFiles(name));
  const cached = kvGet<RefreshedReport>(db, name, PREFLIGHT_KV_KEY)?.value;
  const previous = cached && !isFormOnly(cached) ? cached : undefined;
  if (!previous && fields.ok) {
    if (cached) kvDelete(db, name, PREFLIGHT_KV_KEY);
    return undefined;
  }

  const keepProblems: PreflightIssue[] = (previous?.problems ?? []).filter((p) => !FIELD_FILES.has(p.file));
  const keepWarnings: PreflightIssue[] = (previous?.warnings ?? []).filter((p) => !FIELD_FILES.has(p.file));
  const problems = [...fields.problems, ...keepProblems];
  const report: RefreshedReport = {
    ok: problems.length === 0,
    profile: name,
    problems,
    warnings: [...fields.warnings, ...keepWarnings],
    checked_at: previous?.checked_at ?? now.toISOString(),
    fields_checked_at: now.toISOString(),
    checks: previous?.checks ?? [FIELDS_CHECK],
    skipped: previous?.skipped ?? [],
    fields_refreshed: true,
  };
  kvSet(db, name, PREFLIGHT_KV_KEY, report, now);
  return report;
}

// ---------------------------------------------------------------------------------------------
// Blacklist

export const BLACKLIST_TYPES = ["company", "job", "keyword"] as const;
export type BlacklistType = (typeof BLACKLIST_TYPES)[number];
export const DEFAULT_JOB_REASON = "manual";
const LIST_KEY = { company: "companies", keyword: "keywords" } as const;

export type BlacklistOutcome =
  | { ok: true; status: "added" | "exists" | "removed" | "absent" }
  | { ok: false; error: string };

export function isBlacklistType(v: unknown): v is BlacklistType {
  return typeof v === "string" && (BLACKLIST_TYPES as readonly string[]).includes(v);
}

function blacklistValue(type: BlacklistType, raw: string): { value: string } | { error: string } {
  const value = raw.trim();
  if (value === "") return { error: "Değer boş olamaz" };
  if (type === "job") {
    let url: URL | undefined;
    try {
      url = new URL(value);
    } catch {
      url = undefined;
    }
    if (!url || (url.protocol !== "http:" && url.protocol !== "https:")) return { error: "İlan için http(s) adresi gerekli" };
  }
  return { value };
}

/** Same dedupe semantics as `jat blacklist add|remove` (edit.ts primitives, locked writer). */
export async function changeBlacklist(
  name: string,
  op: "add" | "remove",
  type: BlacklistType,
  rawValue: string,
  reason?: string,
): Promise<BlacklistOutcome> {
  const checked = blacklistValue(type, rawValue);
  if ("error" in checked) return { ok: false, error: checked.error };
  const { value } = checked;
  const jobReason = reason?.trim() || DEFAULT_JOB_REASON;
  try {
    const { result } = await updateProfileFile(name, "blacklist", (doc) => {
      if (op === "add") return type === "job" ? addJob(doc, value, jobReason) : addToStringList(doc, LIST_KEY[type], value);
      return type === "job" ? removeJob(doc, value) : removeFromStringList(doc, LIST_KEY[type], value);
    });
    return { ok: true, status: result };
  } catch (err) {
    if (err instanceof ProfileError) return { ok: false, error: err.message };
    throw err;
  }
}
