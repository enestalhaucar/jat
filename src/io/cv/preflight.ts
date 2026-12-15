import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { installHint } from "@/core/install-hints";
import type { PreflightCheckResult, PreflightContext, PreflightIssue } from "@/core/profile/preflight";
import { type BuildCvOptions, type CvBuildFailure, buildCv } from "@/io/cv/build";
import { jatRoot, profileDir } from "@/io/paths";
import { existingProfileDir } from "@/io/profile/names";

/**
 * Preflight check "cv" (RULES §2.1, cv/main.tex row): the master CV exists, is not the template's
 * example CV, compiles and is one page. Builds in a temp dir; nothing is written into the profile.
 */

export const CV_FILE = "cv/main.tex";
const EXAMPLE_PROFILE = "example";
const MAX_LOG_CHARS = 300;

export function masterCvPath(profile: string): string {
  return path.join(existingProfileDir(profile), "cv", "main.tex");
}

const squashed = (text: string) => text.replace(/\s+/g, " ").trim();

/** True for the CV of the invented person in profiles/example, whitespace differences aside. */
export function isExampleCvText(tex: string): boolean {
  const own = squashed(tex);
  return [profileDir(EXAMPLE_PROFILE), path.join(jatRoot(), "profiles", EXAMPLE_PROFILE)]
    .map((dir) => path.join(dir, "cv", "main.tex"))
    .some((example) => existsSync(example) && squashed(readFileSync(example, "utf8")) === own);
}

/** True while the profile still has the CV it was copied with. */
function isExampleCv(profile: string, cv: string): boolean {
  return profile !== EXAMPLE_PROFILE && existsSync(cv) && isExampleCvText(readFileSync(cv, "utf8"));
}

export const CV_IS_EXAMPLE: PreflightIssue = {
  code: "CV_IS_EXAMPLE",
  file: CV_FILE,
  path: "",
  message_tr: `${CV_FILE} hâlâ örnek CV. Kendi İngilizce CV'ni koy.`,
};

function lastLogLines(log: string[] | undefined): string {
  const text = (log ?? []).slice(-5).join(" | ");
  return text.length > MAX_LOG_CHARS ? `…${text.slice(-MAX_LOG_CHARS)}` : text;
}

export function cvIssue(failure: CvBuildFailure): PreflightIssue {
  const base = { code: failure.code, file: CV_FILE, path: "" };
  switch (failure.code) {
    case "CV_MISSING":
      return { ...base, message_tr: `CV yok (${CV_FILE}). Dashboard'daki CV kartından .tex veya PDF yükle ya da /jat-setup'a dosyanın yerini söyle.` };
    case "CV_BUILD_TIMEOUT":
      return {
        ...base,
        message_tr: `${CV_FILE} zamanında derlenemedi (zaman aşımı). Önce "pnpm -s jat doctor --warm" çalıştır, sonra tekrar dene.`,
      };
    case "CV_NOT_ONE_PAGE":
      return { ...base, message_tr: `${CV_FILE} ${failure.pages ?? "?"} sayfa. CV tek sayfa olmalı: kısalt.` };
    case "CV_BUILD_FAILED": {
      if (failure.tool_missing) return { ...base, message_tr: `${CV_FILE} derlenemedi: tectonic bulunamadı. ${installHint("tectonic")}` };
      const log = lastLogLines(failure.log);
      return { ...base, message_tr: `${CV_FILE} derlenemedi: ${failure.message}.${log ? ` Son satırlar: ${log}` : ""}` };
    }
  }
}

export function makeCvPreflightCheck(opts: Omit<BuildCvOptions, "out"> = {}) {
  return async (ctx: PreflightContext): Promise<PreflightCheckResult> => {
    const cv = masterCvPath(ctx.profile);
    if (isExampleCv(ctx.profile, cv)) return { problems: [CV_IS_EXAMPLE] };
    const result = await buildCv(cv, opts);
    return { problems: result.ok ? [] : [cvIssue(result)] };
  };
}

export const cvPreflightCheck = makeCvPreflightCheck();
