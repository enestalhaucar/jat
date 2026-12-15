import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { CvKind } from "@/core/cv/upload";
import type { PreflightIssue } from "@/core/profile/preflight";
import type { CvSettings } from "@/core/profile/schema";
import { CV_IS_EXAMPLE, CV_TARGETS, cvDir, isExampleCvText, masterCvPath } from "@/io/cv/issues";
import { activeCvSource, buildProblem, currentBuild, lastBuild } from "@/io/cv/master";
import { checkOwnerCv } from "@/io/cv/owner";
import type { Db } from "@/io/db/repo";
import { loadCvSettings } from "@/io/profile/load";

/** What the dashboard's CV card shows. Reads files and the remembered build; never compiles. */

/**
 * "unbuilt": main.tex was placed or changed by hand since the last build. "pdf_waiting": tailoring is
 * on and the PDF still has to become a .tex. "unusable": the PDF cannot be sent (the problem says why).
 */
export type CvState = "none" | "pdf_waiting" | "example" | "unbuilt" | "ready" | "too_long" | "failed" | "unusable";

export interface CvView {
  mode: CvSettings["mode"];
  maxPages: number;
  state: CvState;
  /** `as_is`: the file that is sent. null: no CV, or every job gets its own version. */
  sent: CvKind | null;
  /** `as_is` with both files there: the one that is not sent. */
  unused: CvKind | null;
  pages: number | null;
  problem: string | null;
  log: string[];
  /** The compiled PDF belongs to the current main.tex. */
  preview: boolean;
  /** cv/source.pdf exists. `waiting`: tailoring is on and it is newer than main.tex, so it still has to be converted. */
  source: { waiting: boolean } | null;
}

function mtime(file: string): number | null {
  const s = statSync(file, { throwIfNoEntry: false });
  return s?.isFile() ? s.mtimeMs : null;
}

function problemState(problem: PreflightIssue | null, other: CvState): CvState {
  if (!problem) return "ready";
  return problem.code === "CV_TOO_MANY_PAGES" ? "too_long" : problem.code === "CV_IS_EXAMPLE" ? "example" : other;
}

/** The state of cv/main.tex, in either mode. */
function texView(db: Db, profile: string, maxPages: number): Pick<CvView, "state" | "pages" | "problem" | "log" | "preview"> {
  const nothing = { pages: null, problem: null, log: [], preview: false };
  if (isExampleCvText(readFileSync(masterCvPath(profile), "utf8"))) return { ...nothing, state: "example", problem: CV_IS_EXAMPLE.message_tr };
  const build = lastBuild(db, profile);
  const preview = currentBuild(db, profile) !== null;
  if (!build || (build.pages !== null && !preview)) return { ...nothing, state: "unbuilt" };
  const problem = buildProblem(build, maxPages);
  return { state: problemState(problem, "failed"), pages: build.pages, problem: problem?.message_tr ?? null, log: build.log, preview };
}

export async function loadCvView(db: Db, profile: string): Promise<CvView> {
  const { mode, max_pages: maxPages } = loadCvSettings(profile);
  const texAt = mtime(masterCvPath(profile));
  const pdfAt = mtime(path.join(cvDir(profile), CV_TARGETS.pdf));
  const base: CvView = {
    mode,
    maxPages,
    state: "none",
    sent: null,
    unused: null,
    pages: null,
    problem: null,
    log: [],
    preview: false,
    source: pdfAt === null ? null : { waiting: false },
  };

  if (mode === "tailored") {
    const view = { ...base, source: pdfAt === null ? null : { waiting: texAt === null || pdfAt > texAt } };
    if (texAt === null) return pdfAt === null ? view : { ...view, state: "pdf_waiting" };
    return { ...view, ...texView(db, profile, maxPages) };
  }

  const sent = activeCvSource(profile);
  if (sent === null) return base;
  const view: CvView = { ...base, sent, unused: texAt !== null && pdfAt !== null ? (sent === "pdf" ? "tex" : "pdf") : null };
  if (sent === "tex") return { ...view, ...texView(db, profile, maxPages) };
  const { pages, problem } = await checkOwnerCv(db, profile, { maxPages, build: null });
  return { ...view, state: problemState(problem, "unusable"), pages, problem: problem?.message_tr ?? null };
}
