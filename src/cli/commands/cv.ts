import { readFileSync } from "node:fs";
import path from "node:path";
import type { Command } from "commander";
import { CliError, printJson } from "@/cli/output";
import { profileAction } from "@/cli/commands/profile";
import { type CoverCheckResult, checkCover } from "@/core/cv/cover";
import { type FabricationResult, checkCvFabrication } from "@/core/cv/fabrication";
import { type CvBuildOk, buildCv } from "@/io/cv/build";
import { CvPathError, resolveCvPath } from "@/io/cv/paths";
import { masterCvPath } from "@/io/cv/preflight";
import { recordCvBuild } from "@/io/cv/record";
import { getDb } from "@/io/db/client";
import type { Db } from "@/io/db/repo";

/**
 * jat cv build | cv check | cover check (RULES §6). --tex/--file/--out must be inside the data dir
 * or the profile folder. Exit 0 when the CV/letter passes, 2 with {error, code} otherwise.
 */

async function cvAction<T>(fn: () => Promise<T> | T): Promise<T> {
  return profileAction(async () => {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof CvPathError) throw new CliError(err.code, err.message, err.details);
      throw err;
    }
  });
}

function readMaster(profile: string): string {
  const file = masterCvPath(profile);
  try {
    return readFileSync(file, "utf8");
  } catch {
    throw new CliError("CV_MISSING", `profiles/${profile}/cv/main.tex not found`);
  }
}

export async function cvBuild(
  profile: string,
  opts: { tex: string; out: string },
  deps: { db?: Db; now?: Date; timeoutMs?: number } = {},
): Promise<CvBuildOk> {
  const tex = resolveCvPath(opts.tex, profile, { extensions: [".tex"], mustExist: true, option: "--tex" });
  const out = resolveCvPath(opts.out, profile, { extensions: [".pdf"], mustExist: false, option: "--out" });
  // Another application's cv.tex must not be able to write this one's cv.pdf.
  if (path.dirname(out) !== path.dirname(tex)) {
    throw new CliError("PATH_NOT_ALLOWED", `--out must be in the folder of --tex: ${opts.out}`, { path: opts.out, folder: path.dirname(tex) });
  }
  const r = await buildCv(tex, { out, timeoutMs: deps.timeoutMs });
  if (!r.ok) {
    const { ok, code, message, ...details } = r;
    throw new CliError(code, message, { ok, ...details });
  }
  recordCvBuild(deps.db ?? getDb(), profile, { tex, hash: r.hash, pages: r.pages, pdf: r.pdf, pdf_hash: r.pdf_hash }, deps.now);
  return r;
}

export function cvCheck(profile: string, opts: { tex: string }): FabricationResult {
  const tex = resolveCvPath(opts.tex, profile, { extensions: [".tex"], mustExist: true, option: "--tex" });
  return checkCvFabrication(readFileSync(tex, "utf8"), readMaster(profile));
}

export function coverCheck(profile: string, opts: { file: string; allow?: string[] }): CoverCheckResult {
  const file = resolveCvPath(opts.file, profile, { extensions: [".md", ".txt"], mustExist: true, option: "--file" });
  return checkCover(readFileSync(file, "utf8"), readMaster(profile), { allow: opts.allow ?? [] });
}

/** The refusal of a letter that failed its check, for `cover check` and `app applying`. */
export function coverRefusal(r: CoverCheckResult): { code: string; message: string } {
  const parts = [
    ...(r.errors.length > 0 ? [`${r.errors.length} fact(s) the master CV does not contain`] : []),
    ...r.problems.map((p) => p.message),
  ];
  return {
    code: r.errors.length > 0 ? "COVER_FABRICATION" : (r.problems[0]?.code ?? "COVER_CHECK_FAILED"),
    message: `cover letter rejected: ${parts.join("; ")}`,
  };
}

function collect(value: string, previous: string[]): string[] {
  return [...previous, value];
}

function printResult(result: { ok: boolean }, code: string, error: string): void {
  if (result.ok) {
    printJson(result);
    return;
  }
  printJson({ ...result, error, code });
  process.exitCode = 2;
}

export function register(program: Command): void {
  const cv = program.command("cv").description("Compile a tailored CV and check it against profiles/<name>/cv/main.tex.");

  cv.command("build")
    .description(
      "Compile a .tex with tectonic in a temp dir, require one page, copy the PDF to --out and record the build hash. " +
        "→ {ok, pages, hash, pdf, pdf_hash}; exit 2 with CV_BUILD_FAILED | CV_BUILD_TIMEOUT | CV_NOT_ONE_PAGE | CV_MISSING.",
    )
    .argument("<profile>", "profile name")
    .requiredOption("--tex <path>", "tailored CV (.tex) inside the data dir or the profile folder")
    .requiredOption("--out <path>", "destination PDF, in the same folder as --tex")
    .action((profile: string, opts: { tex: string; out: string }) =>
      cvAction(async () => {
        printJson(await cvBuild(profile, opts));
      }),
    );

  cv.command("check")
    .description(
      "Fabrication check of a tailored CV against the master CV. → {ok, errors: [{token, kind}], warnings}; " +
        "exit 2 with CV_FABRICATION when there are errors (warnings never block).",
    )
    .argument("<profile>", "profile name")
    .requiredOption("--tex <path>", "tailored CV (.tex) inside the data dir or the profile folder")
    .action((profile: string, opts: { tex: string }) =>
      cvAction(() => {
        const r = cvCheck(profile, opts);
        printResult(r, "CV_FABRICATION", `the tailored CV adds ${r.errors.length} fact(s) the master CV does not contain`);
      }),
    );

  const cover = program.command("cover").description("Check a cover letter against profiles/<name>/cv/main.tex.");

  cover
    .command("check")
    .description(
      "Fabrication check against the master CV + at most 200 words + English. " +
        "→ {ok, words, errors, warnings, problems: [{code, message}]}; exit 2 with COVER_FABRICATION, COVER_TOO_LONG or COVER_NOT_ENGLISH.",
    )
    .argument("<profile>", "profile name")
    .requiredOption("--file <path>", "cover letter (.md or .txt) inside the data dir or the profile folder")
    .option("--allow <phrase>", "company name or job title from the posting (repeatable)", collect, [])
    .action((profile: string, opts: { file: string; allow: string[] }) =>
      cvAction(() => {
        const r = coverCheck(profile, opts);
        const { code, message } = coverRefusal(r);
        printResult(r, code, message);
      }),
    );
}
