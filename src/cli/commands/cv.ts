import { readFileSync, realpathSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Command } from "commander";
import { CliError, printJson } from "@/cli/output";
import { profileAction } from "@/cli/commands/profile";
import { type CoverCheckResult, type CvText, checkCover } from "@/core/cv/cover";
import { type FabricationResult, checkCvFabrication } from "@/core/cv/fabrication";
import { MIN_COVERAGE, type SourceComparison, compareWithSource } from "@/core/cv/source";
import { MAX_CV_BYTES, tooBig } from "@/core/cv/upload";
import { type BuildCvOptions, type CvBuildOk, buildCv } from "@/io/cv/build";
import { type CvImportResult, importCv, resolveCvFile } from "@/io/cv/master";
import { CvPathError, resolveCvPath } from "@/io/cv/paths";
import { CV_DRAFT, cvDir, masterCvPath } from "@/io/cv/issues";
import { ownerCvText } from "@/io/cv/owner";
import { recordCvBuild } from "@/io/cv/record";
import { PdfReadError, hasReadableText, readSourcePdf } from "@/io/cv/source-pdf";
import { getDb } from "@/io/db/client";
import type { Db } from "@/io/db/repo";
import { loadCvSettings } from "@/io/profile/load";

/**
 * jat cv import | cv compare-source | cv build | cv check | cover check (RULES §2, §6).
 * --tex/--file/--out must be inside the data dir or the profile folder; only `cv import` reads a
 * file from anywhere, because the owner says where their CV is. Exit 0 when the CV/letter passes,
 * 2 with {error, code} otherwise.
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

/** profiles/<name>/cv/draft.tex: what /jat-setup wrote from the owner's CV, not a CV the owner handed over. */
function isDraft(profile: string, file: string): boolean {
  const draft = path.join(cvDir(profile), CV_DRAFT);
  return statSync(draft, { throwIfNoEntry: false }) !== undefined && realpathSync(draft) === realpathSync(file);
}

/** Takes the owner's own .tex or .pdf over into profiles/<name>/cv (same code as the dashboard upload). */
export async function cvImport(
  profile: string,
  opts: { file: string },
  deps: { db?: Db; now?: Date; build?: Pick<BuildCvOptions, "tectonic" | "timeoutMs"> } = {},
): Promise<Extract<CvImportResult, { ok: true }>> {
  const file = path.resolve(opts.file.replace(/^~(?=\/)/, os.homedir()));
  const stat = statSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile()) throw new CliError("FILE_NOT_FOUND", `--file not found: ${opts.file}`, { path: opts.file });
  const r =
    stat.size > MAX_CV_BYTES
      ? tooBig()
      : await importCv(
          profile,
          { name: path.basename(file), bytes: readFileSync(file) },
          { ...deps, db: deps.db ?? getDb(), draft: isDraft(profile, file) },
        );
  if (!r.ok) throw new CliError(r.code, r.message_tr, { path: opts.file });
  return r;
}

export interface SourceReport extends SourceComparison {
  ok: boolean;
  code?: "CV_SOURCE_MISMATCH" | "CV_SOURCE_UNREADABLE";
  source_pages: number;
}

/** Facts of the .tex (default cv/main.tex) that the text of cv/source.pdf does not have. */
export async function cvCompareSource(profile: string, opts: { tex?: string }): Promise<SourceReport> {
  const tex = opts.tex ? readFileSync(resolveCvPath(opts.tex, profile, { extensions: [".tex"], mustExist: true, option: "--tex" }), "utf8") : readMaster(profile);
  const file = resolveCvFile(profile, "source.pdf");
  if (!file) throw new CliError("CV_SOURCE_MISSING", `profiles/${profile}/cv/source.pdf not found; add it with: pnpm -s jat cv import`);
  let pdf;
  try {
    pdf = await readSourcePdf(readFileSync(file.path));
  } catch (err) {
    if (err instanceof PdfReadError) throw new CliError(err.code, err.message_tr);
    throw err;
  }
  const comparison = compareWithSource(tex, pdf);
  const unreadable = !hasReadableText(pdf) || comparison.coverage < MIN_COVERAGE;
  const code = unreadable ? "CV_SOURCE_UNREADABLE" : comparison.errors.length > 0 ? "CV_SOURCE_MISMATCH" : undefined;
  return { ok: code === undefined, ...(code ? { code } : {}), source_pages: pdf.pages, ...comparison };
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
  const r = await buildCv(tex, { out, timeoutMs: deps.timeoutMs, maxPages: loadCvSettings(profile).max_pages });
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

/** What a letter is compared with (RULES §6.0): the CV that is sent, or cv/main.tex when it is tailored per job. */
export async function coverMaster(profile: string): Promise<CvText> {
  if (loadCvSettings(profile).mode === "tailored") return readMaster(profile);
  const r = await ownerCvText(profile);
  if (!r.ok) throw new CliError(r.problem.code, `the letter cannot be checked against the CV: ${r.problem.message_tr}`);
  return r.text;
}

/** Without `master`: cv/main.tex. */
export function coverCheck(profile: string, opts: { file: string; allow?: string[] }, master: CvText = readMaster(profile)): CoverCheckResult {
  const file = resolveCvPath(opts.file, profile, { extensions: [".md", ".txt"], mustExist: true, option: "--file" });
  return checkCover(readFileSync(file, "utf8"), master, { allow: opts.allow ?? [] });
}

/** The refusal of a letter that failed its check, for `cover check` and `app applying`. */
export function coverRefusal(r: CoverCheckResult): { code: string; message: string } {
  const parts = [
    ...(r.errors.length > 0 ? [`${r.errors.length} fact(s) your CV does not contain`] : []),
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
  const cv = program.command("cv").description("Take over the owner's CV; compile a tailored CV and check it against profiles/<name>/cv/main.tex.");

  cv.command("import")
    .description(
      "Take the owner's own CV over into the profile: .tex → cv/main.tex (built at once), .pdf → cv/source.pdf. The file taken over last is the one " +
        "that is sent unchanged (cv.mode as_is), except the profile's own cv/draft.tex. Content is checked (at most 5 MB), the previous file is copied to " +
        "cv/backup/. → {ok, kind, mode, backup, …, problem or build.problem: why it cannot be used yet}; exit 2 with CV_FILE_TYPE | CV_FILE_EMPTY | CV_FILE_TOO_BIG | " +
        "CV_NOT_TEX | CV_NOT_UTF8 | CV_NOT_PDF | CV_PDF_LOCKED | CV_PDF_TOO_LONG | CV_IS_EXAMPLE | CV_TEMPLATE_PROFILE | CV_FOLDER_UNSAFE.",
    )
    .argument("<profile>", "profile name")
    .requiredOption("--file <path>", "the owner's .tex or .pdf, anywhere on this computer")
    .action((profile: string, opts: { file: string }) =>
      cvAction(async () => {
        printJson(await cvImport(profile, opts));
      }),
    );

  cv.command("compare-source")
    .description(
      "Compare a .tex with the text of cv/source.pdf. → {ok, errors: [{token, kind}], warnings, dropped, coverage}; exit 2 with " +
        "CV_SOURCE_MISMATCH (facts the PDF does not have), CV_SOURCE_UNREADABLE (no usable text layer) or CV_SOURCE_MISSING. " +
        "Cannot see facts joined wrongly: the owner still confirms.",
    )
    .argument("<profile>", "profile name")
    .option("--tex <path>", "draft (.tex) inside the profile folder or the data dir; default cv/main.tex")
    .action((profile: string, opts: { tex?: string }) =>
      cvAction(async () => {
        const r = await cvCompareSource(profile, opts);
        const what = r.code === "CV_SOURCE_UNREADABLE" ? "the PDF's text is not usable for a comparison" : `${r.errors.length} fact(s) are not in cv/source.pdf`;
        printResult(r, r.code ?? "", what);
      }),
    );

  cv.command("build")
    .description(
      "Compile a .tex with tectonic in a temp dir, require at most cv.max_pages pages, copy the PDF to --out and record the build hash. " +
        "→ {ok, pages, hash, pdf, pdf_hash}; exit 2 with CV_BUILD_FAILED | CV_BUILD_TIMEOUT | CV_TOO_MANY_PAGES | CV_MISSING.",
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

  const cover = program.command("cover").description("Check a cover letter against the CV that is sent.");

  cover
    .command("check")
    .description(
      "Fabrication check against the CV that is sent (the text of the owner's PDF, or cv/main.tex) + at most 200 words + English. " +
        "→ {ok, words, errors, warnings, problems: [{code, message}]}; exit 2 with COVER_FABRICATION, COVER_TOO_LONG, COVER_NOT_ENGLISH, " +
        "or CV_TEXT_UNREADABLE when the CV has no text to compare with.",
    )
    .argument("<profile>", "profile name")
    .requiredOption("--file <path>", "cover letter (.md or .txt) inside the data dir or the profile folder")
    .option("--allow <phrase>", "company name or job title from the posting (repeatable)", collect, [])
    .action((profile: string, opts: { file: string; allow: string[] }) =>
      cvAction(async () => {
        const r = coverCheck(profile, opts, await coverMaster(profile));
        const { code, message } = coverRefusal(r);
        printResult(r, code, message);
      }),
    );
}
