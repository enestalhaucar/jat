import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { markApplying, markSubmitted, prepareApp, type PreparedAnswer } from "@/cli/commands/app";
import { addBlocked, type BlockReason, resolveBlocked, type ResolveTarget } from "@/cli/commands/blocked";
import { saveEvaluation } from "@/cli/commands/eval";
import { addJob } from "@/cli/commands/job";
import { setProfileValue } from "@/cli/commands/profile";
import { startRun } from "@/cli/commands/run";
import type { ExtractedJobInput } from "@/core/job/extracted";
import { PREFLIGHT_KV_KEY, type PreflightReport } from "@/core/profile/preflight";
import { makeJob } from "@/core/rules/testing";
import type { TransitionEvent } from "@/core/status";
import type { Mode } from "@/core/status-values";
import { applyTransition } from "@/io/applications/transitions";
import { sha256Hex } from "@/io/cv/build";
import { recordCvBuild } from "@/io/cv/record";
import { type Application, type Db, getApplication, kvSet, upsertMailSync } from "@/io/db/repo";
import { openTempDb } from "@/io/db/repo/test-db";
import { loadProfileOrThrow } from "@/io/profile/load";
import { type CliRun, runJat, useTempProfiles as tempProfiles } from "@/io/profile/testing";

/**
 * Test-only: a temp profile, database and data dir with shortcuts for the application flow. The
 * profile tailors its CV (`cv.mode: tailored`); safety/owner-cv.test.ts covers the unchanged one.
 */

export const P = "example";
export const NOW = new Date("2026-12-15T09:00:00Z");
export const minutes = (n: number, from: Date = NOW) => new Date(from.getTime() + n * 60_000);

/** The error a refused command throws. */
export function refusalOf(fn: () => unknown): { code: string; details?: Record<string, unknown> } {
  try {
    fn();
  } catch (err) {
    return err as { code: string; details?: Record<string, unknown> };
  }
  throw new Error("expected a refusal");
}

/** An application prepared with a tailored CV. */
export type TailoredApp = PreparedAnswer & { cv_tex: string };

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
  /** A green preflight and, at the same moment, a successful mail sync. */
  preflight(over?: Partial<PreflightReport>): void;
  mailSync(at: Date, error?: string | null): void;
  /** Syncs the mail just before the start, as /jat-run does, unless `synced` is false. */
  start(mode: Mode, over?: { now?: Date; max?: number; force?: boolean; synced?: boolean }): ReturnType<typeof startRun>;
  /** add + eval save; the default posting is decided `auto`. Returns the application id. */
  posting(over?: PostingOptions): number;
  prepare(appId: number, runId: number, over?: { now?: Date; force?: boolean }): TailoredApp;
  /** What `cv build` leaves behind, without tectonic. */
  stubBuild(prepared: TailoredApp): string;
  /** prepare + stubBuild: everything `applying` asks for. */
  ready(appId: number, runId: number, now?: Date): TailoredApp;
  /** A real run with one application whose submit button was pressed (at minute 5). */
  pressed(over?: PostingOptions): { run: ReturnType<typeof startRun>; appId: number; p: TailoredApp };
  /** `blocked add`, at minute 7. */
  stop(appId: number, reason: BlockReason, text?: string, over?: { now?: Date; submitRejected?: boolean }): ReturnType<typeof addBlocked>;
  /** `blocked resolve`, at minute 8. */
  resolve(itemId: number, to: ResolveTarget): ReturnType<typeof resolveBlocked>;
  /** One event through the state machine at minute 9; throws the refusal's code. */
  applyEvent(appId: number, event: TransitionEvent): void;
  setProfile(change: { path: string; value: string }): Promise<unknown>;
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
  /** Location as the listing shows it; the extraction has its own (`extracted.location`). */
  location?: string | null;
  score?: number;
  extracted?: ExtractedJobInput;
  now?: Date;
}

export function cliFixture(): CliFixture {
  const profiles = tempProfiles([P]);
  const profileYaml = path.join(profiles.dir(P), "profile.yaml");
  writeFileSync(profileYaml, readFileSync(profileYaml, "utf8").replace("mode: as_is", "mode: tailored"));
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
      fx.mailSync(new Date(report.checked_at));
    },
    mailSync: (at, error = null) => void upsertMailSync(tdb.db, P, { lastSyncedAt: at, lastError: error }),
    start(mode, { synced = true, ...over } = {}) {
      if (synced) fx.mailSync(over.now ?? NOW);
      return startRun(tdb.db, P, data(), { mode, now: NOW, ...over });
    },
    posting(over = {}) {
      const n = over.n ?? ++serial;
      const company = over.company ?? `Firma${n} A.Ş.`;
      const title = over.title ?? "Backend Developer";
      const added = addJob(tdb.db, P, data(), {
        site: over.site ?? "linkedin",
        url: over.url ?? `https://jobs.test/listing/${n}`,
        company,
        title,
        location: over.location === undefined ? "İstanbul, Türkiye" : over.location,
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
      if (r.cv_tex === null) throw new Error("the fixture's profile must tailor its CV");
      return { ...r, cv_tex: r.cv_tex };
    },
    stubBuild(prepared) {
      // cv build records the resolved path (macOS temp dirs are symlinks).
      writeFileSync(prepared.cv_pdf_target, "%PDF-1.5 stub");
      const hash = sha256Hex(readFileSync(prepared.cv_tex));
      const pdf_hash = sha256Hex(readFileSync(prepared.cv_pdf_target));
      recordCvBuild(tdb.db, P, { tex: prepared.cv_tex, hash, pages: 1, pdf: realpathSync(prepared.cv_pdf_target), pdf_hash });
      return hash;
    },
    ready(appId, runId, now) {
      const p = fx.prepare(appId, runId, now ? { now } : {});
      fx.stubBuild(p);
      return p;
    },
    pressed(over = {}) {
      const run = fx.start("real");
      const appId = fx.posting(over);
      const p = fx.ready(appId, run.run_id);
      fx.applying(appId, run.run_id);
      return { run, appId, p };
    },
    stop: (appId, reason, text = "x", over = {}) => addBlocked(tdb.db, P, { appId, reason, text, now: minutes(7), ...over }),
    resolve: (itemId, to) => resolveBlocked(tdb.db, P, { itemId, to, now: minutes(8) }),
    applyEvent(appId, event) {
      const { result } = applyTransition(tdb.db, P, appId, event, { now: minutes(9) });
      if (!result.ok) throw new Error(result.code);
    },
    setProfile: ({ path: at, value }) => setProfileValue(P, "profile", at, value),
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

