import type { SQLInputValue } from "node:sqlite";
import type { SortKey } from "@/core/dashboard/lists";

/** The WHERE and ORDER BY parts the dashboard lists share. `a` is applications, `j` is jobs. */

export interface ListFilters {
  /** Company or title contains this. */
  q?: string;
  /** Score limits, inclusive; an application without a score never matches one. */
  min?: number | null;
  max?: number | null;
}

/** The newest evaluation's score, as a correlated subselect. */
export const EVAL_SCORE = `(SELECT e.score FROM evaluations e WHERE e.job_id = a.job_id AND e.profile = a.profile ORDER BY e.id DESC LIMIT 1)`;

function likeEscape(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export function addListFilters(where: string[], params: Record<string, SQLInputValue>, filters: ListFilters): void {
  const q = filters.q?.trim();
  if (q) {
    where.push(
      `(j.company LIKE :q ESCAPE '\\' OR j.title LIKE :q ESCAPE '\\' OR j.company_norm LIKE :qn ESCAPE '\\' OR j.title_norm LIKE :qn ESCAPE '\\')`,
    );
    params.q = `%${likeEscape(q)}%`;
    params.qn = `%${likeEscape(q.toLowerCase())}%`;
  }
  if (filters.min != null) {
    where.push(`${EVAL_SCORE} >= :min`);
    params.min = filters.min;
  }
  if (filters.max != null) {
    where.push(`${EVAL_SCORE} <= :max`);
    params.max = filters.max;
  }
}

/** Rows without a score come last either way; ties are newest first. */
export function orderBy(sort: SortKey, dateSql: string): string {
  const newest = `${dateSql} DESC, a.id DESC`;
  switch (sort) {
    case "score_desc":
      return `${EVAL_SCORE} DESC NULLS LAST, ${newest}`;
    case "score_asc":
      return `${EVAL_SCORE} ASC NULLS LAST, ${newest}`;
    case "date_asc":
      return `${dateSql} ASC, a.id ASC`;
    case "company":
      return `j.company COLLATE NOCASE ASC, ${newest}`;
    case "date_desc":
      return newest;
  }
}
