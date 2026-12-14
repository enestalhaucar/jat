import { z } from "zod";
import { formatIssues, type SchemaIssue } from "@/core/profile/schema";

/**
 * ExtractedJob: the fields the agent reads out of a posting (plan §1.1, step P6). The agent only
 * extracts; every filter decision is made by src/core/rules from these values.
 *
 * Null convention (plan §1.5, RULES §1.2):
 *   - `null` (or an absent key) means "could not be determined". The filter that needs the field
 *     returns `unknown`, and the job is queued, never auto-applied.
 *   - "The posting states no such thing" has its own explicit value: an empty list for
 *     `languages_required`, `suspicious_signals` and `remote_allowed_regions` (no region limit),
 *     `false` for `closed`, and the literal "none" for `required_timezone`.
 * The object is strict so a misspelt key (e.g. `remote_regions`) is an error the agent sees,
 * instead of a silently unknown field.
 */

export const REMOTE_TYPES = ["remote", "hybrid", "onsite"] as const;
export type RemoteType = (typeof REMOTE_TYPES)[number];

export const SENIORITY_LABELS = ["intern", "junior", "mid", "senior", "lead", "staff", "principal"] as const;
export type SeniorityLabel = (typeof SENIORITY_LABELS)[number];

function nullable<T extends z.ZodType>(schema: T) {
  return schema.nullable().default(null);
}

const text = z.string();
const texts = z.array(z.string());
const years = z.number().min(0).max(60);

export const RequiredTimezone = z
  .strictObject({
    /** IANA zone ("America/Los_Angeles"), abbreviation ("PST", "ET", "CET") or "UTC-8". */
    tz: z.string().nullable().optional(),
    /** Hours from UTC, e.g. -8. Wins over `tz` when both are given. */
    utc_offset_hours: z.number().min(-12).max(14).nullable().optional(),
    /** Hours of overlap the posting asks for; absent means the full working day. */
    overlap_hours: z.number().min(0).max(24).nullable().optional(),
  })
  .refine((v) => v.tz != null || v.utc_offset_hours != null, {
    message: "Give tz or utc_offset_hours, or use \"none\" when the posting has no working-hours rule",
  });
export type RequiredTimezone = z.output<typeof RequiredTimezone>;

/** Salary as written in the posting. Interpreted by src/core/salary.ts (P7), not by the filters. */
export const SalaryInfo = z.looseObject({
  currency: z.string().nullable().optional(),
  min: z.number().nullable().optional(),
  max: z.number().nullable().optional(),
  period: z.string().nullable().optional(),
  basis: z.string().nullable().optional(),
  text: z.string().nullable().optional(),
});
export type SalaryInfo = z.output<typeof SalaryInfo>;

export const ExtractedJob = z.strictObject({
  title: nullable(text),
  company: nullable(text),
  /** Location as written ("Istanbul, Türkiye (Hybrid)"). */
  location: nullable(text),
  remote_type: nullable(z.enum(REMOTE_TYPES)),
  /** Remote jobs: ISO-2 codes or region codes (EU, EEA, EUROPE, EMEA, US, GLOBAL…); [] = no limit. */
  remote_allowed_regions: nullable(texts),
  /** Mandatory working hours; "none" = the posting sets none. */
  required_timezone: nullable(z.union([z.literal("none"), RequiredTimezone])),
  required_years_min: nullable(years),
  required_years_max: nullable(years),
  seniority_label: nullable(z.enum(SENIORITY_LABELS)),
  /** Languages the posting makes mandatory ("German", "de"); [] = none beyond the posting's own. */
  languages_required: nullable(texts),
  /** Language the posting is written in: "tr", "en" or another code/name. */
  posting_language: nullable(text),
  /** Main technologies the posting asks for. Not mentioned → null; [] only for a job with no technology at all (fails). */
  tech_stack: nullable(texts),
  /** Short role family ("backend", "mobile", "qa"); used next to the title for role matching. */
  role_family: nullable(text),
  salary_info: nullable(SalaryInfo),
  apply_url: nullable(text),
  /** greenhouse, lever, workday, ashby, smartrecruiters, company, … */
  ats: nullable(text),
  closed: nullable(z.boolean()),
  /** RULES §1.4 / §10 signals (fee, Telegram, ID request, embedded instructions…); [] = none. */
  suspicious_signals: nullable(texts),
});
export type ExtractedJob = z.output<typeof ExtractedJob>;
export type ExtractedJobInput = z.input<typeof ExtractedJob>;

export type ParseExtractedResult = { ok: true; job: ExtractedJob } | { ok: false; issues: SchemaIssue[] };

/** Typed parse for the CLI: never throws, issues carry the field path. */
export function parseExtractedJob(input: unknown): ParseExtractedResult {
  const parsed = ExtractedJob.safeParse(input);
  return parsed.success ? { ok: true, job: parsed.data } : { ok: false, issues: formatIssues(parsed.error) };
}
