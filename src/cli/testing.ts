import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { markApplying, markSubmitted, prepareApp, type PreparedAnswer } from "@/cli/commands/app";
import { saveEvaluation } from "@/cli/commands/eval";
import { addJob } from "@/cli/commands/job";
import { startRun } from "@/cli/commands/run";
import type { ExtractedJobInput } from "@/core/job/extracted";
import { PREFLIGHT_KV_KEY, type PreflightReport } from "@/core/profile/preflight";
import { makeJob } from "@/core/rules/testing";
import type { Mode } from "@/core/status-values";
import { sha256Hex } from "@/io/cv/build";
import { recordCvBuild } from "@/io/cv/record";
import { type Application, type Db, getApplication, kvSet } from "@/io/db/repo";
import { openTempDb } from "@/io/db/repo/test-db";
import { loadProfileOrThrow } from "@/io/profile/load";
import { type CliRun, runJat, useTempProfiles as tempProfiles } from "@/io/profile/testing";

/** Test-only: a temp profile, database and data dir with shortcuts for the application flow. */

export const P = "example";
export const NOW = new Date("2026-12-15T09:00:00Z");
export const minutes = (n: number, from: Date = NOW) => new Date(from.getTime() + n * 60_000);

export interface CliFixture {
  db: Db;
  root: string;
  dataDir: string;
  profilesDir: string;
  data(): ReturnType<typeof loadProfileOrThrow>;
  jat(...args: string[]): CliRun;
  app(id: number): Application;
  /** Writes a file into the temp root and returns its path. */
  file(name: string, content: string): string;
  preflight(over?: Partial<PreflightReport>): void;
  start(mode: Mode, over?: { now?: Date; max?: number; force?: boolean }): ReturnType<typeof startRun>;
  /** add + eval save; the default posting is decided `auto`. Returns the application id. */
  posting(over?: PostingOptions): number;
  prepare(appId: number, runId: number, over?: { now?: Date; force?: boolean }): PreparedAnswer;
  /** What `cv build` leaves behind, without tectonic. */
  stubBuild(prepared: PreparedAnswer): string;
  applying(appId: number, runId: number, over?: { now?: Date; site?: string }): ReturnType<typeof markApplying>;
  submitted(appId: number, prepared: PreparedAnswer, over?: { now?: Date; evidence?: string }): ReturnType<typeof markSubmitted>;
  cleanup(): void;
}

export interface PostingOptions {
  n?: number;
  site?: string;
  company?: string;
  title?: string;
  url?: string;
  applyUrl?: string | null;
  score?: number;
  extracted?: ExtractedJobInput;
  now?: Date;
}

export function cliFixture(): CliFixture {
  const profiles = tempProfiles([P]);
  const tdb = openTempDb();
  const root = mkdtempSync(path.join(os.tmpdir(), "jat-cli-"));
  const dataDir = path.join(root, "data");
  const previousData = process.env.JAT_DATA_DIR;
  process.env.JAT_DATA_DIR = dataDir;
  let serial = 0;
  const data = () => loadProfileOrThrow(P);

  const fx: CliFixture = {
    db: tdb.db,
    root,
    dataDir,
    profilesDir: profiles.profilesDir,
    data,
    jat: (...args) => runJat(args, profiles.profilesDir),
    app: (id) => getApplication(tdb.db, P, id)!,
    file(name, content) {
      const p = path.join(root, name);
      writeFileSync(p, content);
      return p;
    },
    preflight(over = {}) {
      const report: PreflightReport = {
        ok: true,
        profile: P,
        problems: [],
        warnings: [],
        checked_at: minutes(-10).toISOString(),
        checks: ["fields", "cv"],
        skipped: [],
        ...over,
      };
      kvSet(tdb.db, P, PREFLIGHT_KV_KEY, report);
    },
    start: (mode, over = {}) => startRun(tdb.db, P, data(), { mode, now: NOW, ...over }),
    posting(over = {}) {
      const n = over.n ?? ++serial;
      const company = over.company ?? `Firma${n} A.Ş.`;
      const title = over.title ?? "Backend Developer";
      const added = addJob(tdb.db, P, data(), {
        site: over.site ?? "linkedin",
        url: over.url ?? `https://jobs.test/listing/${n}`,
        company,
        title,
        location: "İstanbul, Türkiye",
        rawText: "Java and Spring Boot backend services.",
        now: over.now ?? minutes(-5),
      });
      if (added.duplicate || added.blocked) throw new Error(`fixture posting not added: ${JSON.stringify(added)}`);
      const apply_url = over.applyUrl === undefined ? `https://boards.greenhouse.io/firma${n}/jobs/1` : over.applyUrl;
      saveEvaluation(tdb.db, P, data(), {
        jobId: added.job_id,
        extracted: makeJob({ company, title, apply_url, ...over.extracted }),
        score: over.score ?? 82,
        reasons: "Java backend, fits.",
        now: over.now ?? minutes(-4),
      });
      return added.application_id;
    },
    prepare(appId, runId, over = {}) {
      const r = prepareApp(tdb.db, P, data(), { appId, runId, now: minutes(1), ...over });
      if (r.skipped) throw new Error(`prepare skipped: ${JSON.stringify(r)}`);
      return r;
    },
    stubBuild(prepared) {
      // cv build records the resolved path (macOS temp dirs are symlinks).
      writeFileSync(prepared.cv_pdf_target, "%PDF-1.5 stub");
      const hash = sha256Hex(readFileSync(prepared.cv_tex));
      recordCvBuild(tdb.db, P, { tex: prepared.cv_tex, hash, pages: 1, pdf: realpathSync(prepared.cv_pdf_target) });
      return hash;
    },
    applying: (appId, runId, over = {}) =>
      markApplying(tdb.db, P, data(), { appId, runId, site: over.site ?? "greenhouse", now: over.now ?? minutes(5) }),
    submitted(appId, prepared, over = {}) {
      writeFileSync(prepared.evidence_path, "png");
      const answersFile = fx.file("answers-input.json", JSON.stringify({ "Notice period": "1 ay" }));
      return markSubmitted(tdb.db, P, {
        appId,
        evidence: over.evidence ?? prepared.evidence_path,
        answersFile,
        now: over.now ?? minutes(6),
      });
    },
    cleanup() {
      if (previousData === undefined) delete process.env.JAT_DATA_DIR;
      else process.env.JAT_DATA_DIR = previousData;
      tdb.cleanup();
      profiles.cleanup();
      rmSync(root, { recursive: true, force: true });
    },
  };
  return fx;
}

