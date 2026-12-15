import { existsSync, readFileSync } from "node:fs";
import type { PreflightCheckResult, PreflightContext } from "@/core/profile/preflight";
import { type BuildCvOptions, buildCv } from "@/io/cv/build";
import { CV_IS_EXAMPLE, cvIssue, isExampleCv, masterCvPath } from "@/io/cv/issues";
import { checkOwnerCv } from "@/io/cv/owner";
import { getDb } from "@/io/db/client";
import type { Db } from "@/io/db/repo";
import { loadCvSettings } from "@/io/profile/load";

/**
 * Preflight check "cv" (RULES §2.1, §6.0). `as_is`: the file that is sent is there, is a CV of the
 * owner's own, can be read and is not too long; LaTeX is needed only when that file is a .tex.
 * `tailored`: cv/main.tex compiles and is not too long. Nothing is written into the profile.
 */
export function makeCvPreflightCheck(opts: Pick<BuildCvOptions, "tectonic" | "timeoutMs"> & { db?: Db } = {}) {
  return async (ctx: PreflightContext): Promise<PreflightCheckResult> => {
    const { db, ...build } = opts;
    const { mode, max_pages: maxPages } = loadCvSettings(ctx.profile);
    if (mode === "as_is") {
      const { problem } = await checkOwnerCv(db ?? getDb(), ctx.profile, { maxPages, build });
      return { problems: problem ? [problem] : [] };
    }
    const cv = masterCvPath(ctx.profile);
    if (existsSync(cv) && isExampleCv(ctx.profile, readFileSync(cv, "utf8"))) return { problems: [CV_IS_EXAMPLE] };
    const result = await buildCv(cv, { ...build, maxPages });
    return { problems: result.ok ? [] : [cvIssue(result, maxPages)] };
  };
}

export const cvPreflightCheck = makeCvPreflightCheck();
