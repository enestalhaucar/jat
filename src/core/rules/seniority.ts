import type { ExtractedJob, SeniorityLabel } from "@/core/job/extracted";
import type { Profile } from "@/core/profile/schema";
import { matchKey } from "@/core/text";
import { fail, type FilterResult, pass, unknown } from "./codes";

/**
 * Experience and seniority (RULES §3.2), flexible matching.
 *
 * The posting's years range [lo, hi] comes from required_years_min/max; when neither is given it
 * comes from the seniority label, and when there is no label, from the title ("Senior …").
 * With experience Y, stretch_up U and stretch_down D:
 *   - lo > Y + U → SENIORITY_ABOVE_RANGE (1 year → up to 3, 3 years → up to 5)
 *   - hi < Y − D → SENIORITY_BELOW_RANGE (an open-ended range never is)
 *   - intern (label or title) → INTERN, always
 * Bounds are inclusive. Nothing known → unknown.
 */

/** RULES §3.2: Junior ≈ 0-2, Mid ≈ 2-5, Senior ≈ 5+, Lead/Staff/Principal ≈ 8+. */
export const LABEL_YEARS: Record<Exclude<SeniorityLabel, "intern">, readonly [number, number]> = {
  junior: [0, 2],
  mid: [2, 5],
  senior: [5, Infinity],
  lead: [8, Infinity],
  staff: [8, Infinity],
  principal: [8, Infinity],
};

/** Title words → label, in matchKey form (whole-word match). */
const TITLE_LABELS: readonly [SeniorityLabel, readonly string[]][] = [
  ["intern", ["intern", "internship", "stajyer", "stajyeri", "stajer", "staj", "staji", "trainee"]],
  ["principal", ["principal"]],
  ["staff", ["staff"]],
  ["lead", ["lead", "tech lead", "team lead", "takim lideri", "teknik lider"]],
  ["senior", ["senior", "sr", "kidemli", "kd"]],
  ["mid", ["mid", "mid level", "orta seviye", "intermediate"]],
  ["junior", ["junior", "jr", "entry level", "new grad", "graduate", "yeni mezun"]],
];

/** Every seniority label the title names ("Mid/Senior Backend" → mid, senior). */
export function labelsFromTitle(title: string): SeniorityLabel[] {
  const key = ` ${matchKey(title)} `;
  return TITLE_LABELS.filter(([, words]) => words.some((w) => key.includes(` ${w} `))).map(([label]) => label);
}

type Range = readonly [number, number];

function rangeFromLabels(labels: readonly Exclude<SeniorityLabel, "intern">[]): Range | null {
  if (labels.length === 0) return null;
  const ranges = labels.map((l) => LABEL_YEARS[l]);
  return [Math.min(...ranges.map((r) => r[0])), Math.max(...ranges.map((r) => r[1]))];
}

function formatRange([lo, hi]: Range): string {
  return hi === Infinity ? `${lo}+ years` : `${lo}-${hi} years`;
}

export function seniorityFilter(
  job: Pick<ExtractedJob, "required_years_min" | "required_years_max" | "seniority_label" | "title">,
  profile: Profile,
): FilterResult {
  const titleLabels = job.title ? labelsFromTitle(job.title) : [];
  // Internships are never applied to: the title alone is enough, whatever the label says.
  if (job.seniority_label === "intern" || titleLabels.includes("intern")) return fail("seniority", "INTERN");
  const labels = job.seniority_label ? [job.seniority_label] : titleLabels;

  let range: Range | null;
  const { required_years_min: min, required_years_max: max } = job;
  if (min !== null || max !== null) {
    const a = min ?? 0;
    const b = max ?? Infinity;
    range = a <= b ? [a, b] : [b, a];
  } else {
    range = rangeFromLabels(labels.filter((l): l is Exclude<SeniorityLabel, "intern"> => l !== "intern"));
  }
  if (range === null) return unknown("seniority", "SENIORITY_UNKNOWN");

  const { years, stretch_up, stretch_down } = profile.experience;
  const detail = formatRange(range);
  if (range[0] > years + stretch_up) return fail("seniority", "SENIORITY_ABOVE_RANGE", detail);
  if (range[1] < years - stretch_down) return fail("seniority", "SENIORITY_BELOW_RANGE", detail);
  return pass("seniority", "SENIORITY_IN_RANGE", detail);
}
