import { realpathSync } from "node:fs";
import path from "node:path";
import { type Command, Option } from "commander";
import { CliError, printJson } from "@/cli/output";
import type { RemoteType } from "@/core/job/extracted";
import { PREFLIGHT_KV_KEY, type PreflightReport } from "@/core/profile/preflight";
import { jobKeys } from "@/core/rules/dedupe";
import type { ReasonCode } from "@/core/rules/codes";
import { transition, type TransitionContext, type TransitionEvent } from "@/core/status";
import type { BlockedType, Decision } from "@/core/status-values";
import { getDb } from "@/io/db/client";
import {
  classifyEmail,
  getApplication,
  insertApplication,
  insertBlockedItem,
  insertEmail,
  insertEvaluation,
  insertJob,
  insertRun,
  insertSiteEvent,
  endRun,
  kvSet,
  localDayRange,
  recordStatusChange,
  tx,
  updateApplication,
  upsertMailSync,
  type Application,
  type Db,
  type Job,
} from "@/io/db/repo";
import { dataDir, dbPath, jatRoot, profilesDir } from "@/io/paths";
import { isValidProfileName } from "@/io/profile/names";

/**
 * `jat dev seed`: fake data so every dashboard page can be shown empty and full. A development
 * tool: it only ever writes to the database, never to profiles/. Seeded status changes go through
 * the real state machine (src/core/status.ts), so the data is a path the product can produce.
 */

export const SCENARIOS = ["empty", "full"] as const;
export type Scenario = (typeof SCENARIOS)[number];

const SEED_TIME_ZONE = "Europe/Istanbul";
const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_MS = 60 * 1000;

/** The only profile that holds no one's real history. */
const SEED_PROFILE = "example";

/** Absolute path with symlinks resolved as far as the path exists. */
function realPath(file: string): string {
  try {
    return realpathSync(file);
  } catch {
    const parent = path.dirname(file);
    return parent === file ? file : path.join(realPath(parent), path.basename(file));
  }
}

/**
 * Seeding first deletes the profile's rows. The database the product uses holds real applications,
 * so only the example profile may be seeded there; any other profile needs JAT_DB to name another
 * file. Without JAT_DB, only the repo's own data/jat.db is a target at all.
 */
export function assertSeedAllowed(profile: string = SEED_PROFILE): void {
  const target = realPath(path.resolve(dbPath()));
  const explicit = process.env.JAT_DB !== undefined && process.env.JAT_DB.trim() !== "";
  const repoDb = realPath(path.join(path.resolve(jatRoot()), "data", "jat.db"));
  const productDb = realPath(path.join(path.resolve(dataDir()), "jat.db"));
  if (!explicit && target !== repoDb) {
    throw new CliError("SEED_REFUSED", "dev seed only runs against data/jat.db or an explicit JAT_DB", { db: target });
  }
  if (profile !== SEED_PROFILE && (target === repoDb || target === productDb)) {
    throw new CliError(
      "SEED_REFUSED",
      `dev seed would delete the real history of profile ${profile}; only "${SEED_PROFILE}" may be seeded in the default database (set JAT_DB to another file)`,
      { db: target, profile },
    );
  }
  const profiles = realPath(path.resolve(profilesDir()));
  if (target === profiles || target.startsWith(profiles + path.sep)) {
    throw new CliError("SEED_REFUSED", "the database path is inside the profiles directory", { db: target });
  }
}

/** Deletes every row of the profile (children first; foreign keys are RESTRICT). */
export function clearProfileData(db: Db, profile: string): Record<string, number> {
  const tables = [
    "status_events",
    "emails",
    "blocked_items",
    "site_events",
    "runs",
    "evaluations",
    "applications",
    "jobs",
    "kv",
    "mail_sync",
  ];
  const removed: Record<string, number> = {};
  tx(db, () => {
    for (const table of tables) {
      removed[table] = Number(db.prepare(`DELETE FROM ${table} WHERE profile = ?`).run(profile).changes);
    }
  });
  return removed;
}

// ---------------------------------------------------------------------------------------------
// Helpers

/** Applies a state-machine event to an application and records it; a refusal is a seed bug. */
function advance(
  db: Db,
  profile: string,
  appId: number,
  event: TransitionEvent,
  at: Date,
  ctx: TransitionContext = {},
  emailId: number | null = null,
): Application {
  const app = getApplication(db, profile, appId)!;
  const result = transition(app.status, event, {
    statusReason: app.statusReason,
    queueApprovedBy: app.queueApprovedBy,
    mode: app.mode,
    ...ctx,
  });
  if (!result.ok) throw new Error(`seed: ${event.kind} refused from ${app.status}: ${result.code}`);
  if (result.noop) return app;
  recordStatusChange(db, {
    applicationId: appId,
    profile,
    from: app.status,
    to: result.to,
    statusReason: result.statusReason,
    by: event.actor,
    emailId,
    now: at,
  });
  return getApplication(db, profile, appId)!;
}

interface JobSpec {
  site: string;
  company: string;
  title: string;
  location: string;
  remote: RemoteType;
  language?: string;
}

interface Timeline {
  /** UTC instant `minutes` after local midnight of the day `daysAgo` days before today. */
  at(daysAgo: number, minutes: number): Date;
}

function timeline(now: Date): Timeline {
  const todayStart = localDayRange(now, SEED_TIME_ZONE).start.getTime();
  return { at: (daysAgo, minutes) => new Date(todayStart - daysAgo * DAY_MS + minutes * MIN_MS) };
}

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

interface Seeded {
  job: Job;
  app: Application;
}

class Seeder {
  private serial = 0;
  readonly counts = { jobs: 0, evaluations: 0, applications: 0, emails: 0, blocked_items: 0, runs: 0, site_events: 0 };

  constructor(
    readonly db: Db,
    readonly profile: string,
  ) {}

  /** Inserts job + `found` application. */
  job(spec: JobSpec, at: Date): Seeded {
    const id = ++this.serial;
    const url = `https://jobs.${spec.site}.example.test/${slug(spec.company)}/${slug(spec.title)}-${id}`;
    const keyed = jobKeys({ company: spec.company, title: spec.title, location: spec.location, remoteType: spec.remote, url });
    if (!keyed.ok) throw new Error(`seed: invalid url ${url}`);
    const k = keyed.keys;
    const job = insertJob(this.db, {
      profile: this.profile,
      sourceSite: spec.site,
      url,
      canonicalUrl: k.canonicalUrl,
      company: spec.company,
      companyNorm: k.companyNorm,
      title: spec.title,
      titleNorm: k.titleNorm,
      location: spec.location,
      locationNorm: k.locationNorm,
      remoteType: spec.remote,
      postingLanguage: spec.language ?? "en",
      dedupeKey: k.dedupeKey,
      discoveredAt: at,
    });
    const app = insertApplication(this.db, {
      jobId: job.id,
      profile: this.profile,
      status: "found",
      by: "agent",
      applySite: spec.site,
      now: at,
    });
    this.counts.jobs++;
    this.counts.applications++;
    return { job, app };
  }

  /** Saves the evaluation and applies the `scored` event. */
  evaluate(s: Seeded, decision: Decision, codes: ReasonCode[], score: number, reasons: string, at: Date): Seeded {
    insertEvaluation(this.db, {
      jobId: s.job.id,
      profile: this.profile,
      decision,
      reasonCodes: codes,
      score,
      scoreReasons: reasons,
      createdAt: at,
    });
    this.counts.evaluations++;
    return { job: s.job, app: advance(this.db, this.profile, s.app.id, { actor: "agent", kind: "scored", decision }, at) };
  }

  step(s: Seeded, event: TransitionEvent, at: Date, ctx: TransitionContext = {}, emailId: number | null = null): Seeded {
    return { job: s.job, app: advance(this.db, this.profile, s.app.id, event, at, ctx, emailId) };
  }

  /** found → scored(auto) → applying → applied, with submitted_at. */
  applied(spec: JobSpec, score: number, at: Date): Seeded {
    let s = this.job(spec, at);
    const t = (m: number) => new Date(at.getTime() + m * MIN_MS);
    s = this.evaluate(s, "auto", AUTO_CODES, score, `Rol ve teknoloji uyumu yüksek (${score}/100)`, t(1));
    s = this.step(s, { actor: "agent", kind: "about_to_submit" }, t(6), { decision: "auto", mode: "real" });
    s = this.step(s, { actor: "agent", kind: "submitted" }, t(9));
    return { job: s.job, app: updateApplication(this.db, this.profile, s.app.id, { submittedAt: t(9) }, t(9)) };
  }

  blocked(s: Seeded, type: BlockedType, text: string, at: Date): void {
    insertBlockedItem(this.db, {
      profile: this.profile,
      type,
      applicationId: s.app.id,
      jobId: s.job.id,
      text,
      url: s.job.url,
      now: at,
    });
    this.counts.blocked_items++;
  }
}

const AUTO_CODES: ReasonCode[] = [
  "ROLE_PRIMARY",
  "TECH_OVERLAP",
  "SENIORITY_IN_RANGE",
  "REMOTE_OK",
  "TIMEZONE_NOT_REQUIRED",
  "LANGUAGE_OK",
  "SCORE_AUTO",
];
const QUEUE_CODES: ReasonCode[] = ["ROLE_SECONDARY", "TECH_OVERLAP", "SENIORITY_IN_RANGE", "REMOTE_REGION_UNKNOWN", "SCORE_REVIEW"];

/** Realistic fake data across every status, a couple of runs, mails and, for the example profile, a green preflight. */
export function seedFull(db: Db, profile: string, now: Date = new Date()): Record<string, number> {
  const tl = timeline(now);
  const seeder = new Seeder(db, profile);
  const { counts } = seeder;

  tx(db, () => {
    clearProfileData(db, profile);

    // --- runs -------------------------------------------------------------------------------
    const dryRun = insertRun(db, { profile, mode: "dry", maxApplications: 5, now: tl.at(2, 600) });
    endRun(db, profile, dryRun.id, {
      endReason: "user_stop",
      counts: { found: 9, dry: 2, queued: 1, skipped: 4 },
      now: tl.at(2, 660),
    });
    const yesterdayRun = insertRun(db, { profile, mode: "real", maxApplications: 15, now: tl.at(1, 540) });
    endRun(db, profile, yesterdayRun.id, {
      endReason: "limit",
      counts: { found: 31, applied: 15, queued: 4, blocked: 2, skipped: 10 },
      now: tl.at(1, 780),
    });
    const todayRun = insertRun(db, { profile, mode: "real", maxApplications: 15, now: tl.at(0, 480) });
    counts.runs = 3;

    // --- applied today (real) -----------------------------------------------------------------
    seeder.applied({ site: "greenhouse", company: "Acme Payments", title: "Backend Engineer", location: "İstanbul, Türkiye (Hybrid)", remote: "hybrid" }, 86, tl.at(0, 490));
    seeder.applied({ site: "indeed", company: "Northwind Teknoloji A.Ş.", title: "Java Developer", location: "İstanbul", remote: "onsite" }, 78, tl.at(0, 520));
    seeder.applied({ site: "lever", company: "Globex", title: "Platform Engineer", location: "Remote (EMEA)", remote: "remote" }, 74, tl.at(0, 560));

    // --- applied earlier, then moved by mail / owner -----------------------------------------
    const interview = seeder.applied({ site: "greenhouse", company: "Initech", title: "Software Engineer", location: "Ankara", remote: "hybrid" }, 81, tl.at(4, 600));
    const rejected = seeder.applied({ site: "linkedin", company: "Umbrella Yazılım", title: "Backend Developer", location: "İstanbul", remote: "hybrid" }, 72, tl.at(5, 620));
    const offer = seeder.applied({ site: "ashby", company: "Hooli", title: "Senior Backend Engineer", location: "Remote (Europe)", remote: "remote" }, 90, tl.at(12, 600));
    const received = seeder.applied({ site: "workday", company: "Contoso", title: "Software Engineer II", location: "İzmir", remote: "onsite" }, 75, tl.at(1, 600));
    const seen = seeder.applied({ site: "kariyer_net", company: "Pied Piper Bilişim", title: "Java Backend Developer", location: "İstanbul", remote: "onsite" }, 77, tl.at(6, 610));
    const silent = seeder.applied({ site: "indeed", company: "Soylent", title: "Backend Engineer", location: "İstanbul", remote: "hybrid" }, 71, tl.at(41, 600));

    // --- queue: one approved by the owner, two waiting -----------------------------------------
    for (const [i, spec] of [
      { site: "linkedin", company: "Stark Systems", title: "Full Stack Developer", location: "Remote", remote: "remote" as RemoteType },
      { site: "indeed", company: "Wayne Enterprises", title: "Software Engineer", location: "İstanbul", remote: "hybrid" as RemoteType },
      { site: "glassdoor", company: "Cyberdyne", title: "Platform Engineer", location: "Remote (Global)", remote: "remote" as RemoteType },
    ].entries()) {
      let s = seeder.job(spec, tl.at(0, 600 + i * 10));
      s = seeder.evaluate(s, "queue", QUEUE_CODES, 62 + i, "Sınırda: bölge kısıtı belirsiz", tl.at(0, 605 + i * 10));
      if (i === 0) updateApplication(db, profile, s.app.id, { queueApproval: { at: tl.at(0, 700), by: "user" } }, tl.at(0, 700));
    }

    // --- skipped, each with a reason code ------------------------------------------------------
    const skips: { spec: JobSpec; codes: ReasonCode[]; score: number; why: string; day: number }[] = [
      { spec: { site: "linkedin", company: "Aperture Labs", title: "Principal Engineer", location: "İstanbul", remote: "onsite" }, codes: ["SENIORITY_ABOVE_RANGE"], score: 30, why: "Kıdem aralığın üstünde", day: 0 },
      { spec: { site: "indeed", company: "Black Mesa", title: "Manuel QA Mühendisi", location: "İstanbul", remote: "onsite" }, codes: ["ROLE_EXCLUDED"], score: 10, why: "Hariç tutulan rol", day: 0 },
      { spec: { site: "linkedin", company: "Oscorp", title: "Backend Engineer", location: "Remote (US only)", remote: "remote" }, codes: ["REMOTE_REGION_NO_AUTH"], score: 40, why: "Remote ama bölge izni yok", day: 1 },
      { spec: { site: "kariyer_net", company: "Vandelay Industries", title: "Java Developer", location: "Berlin", remote: "onsite", language: "de" }, codes: ["ONSITE_ABROAD", "LANGUAGE_REQUIRED_OTHER"], score: 20, why: "Yurt dışı ofis, Almanca zorunlu", day: 2 },
      { spec: { site: "glassdoor", company: "Tyrell Corp", title: "Software Engineer", location: "İstanbul", remote: "hybrid" }, codes: ["SCORE_BELOW_REVIEW"], score: 41, why: "Puan eşiğin altında", day: 3 },
    ];
    for (const [i, sk] of skips.entries()) {
      const at = tl.at(sk.day, 630 + i * 5);
      const s = seeder.job(sk.spec, at);
      seeder.evaluate(s, "skip", sk.codes, sk.score, sk.why, new Date(at.getTime() + MIN_MS));
    }

    // --- blocked: unknown question, login, uncertain submit -------------------------------------
    const autoSpec = (company: string, title: string): JobSpec => ({ site: "greenhouse", company, title, location: "İstanbul", remote: "hybrid" });
    {
      const at = tl.at(0, 640);
      let s = seeder.job(autoSpec("Massive Dynamic", "Backend Engineer"), at);
      s = seeder.evaluate(s, "auto", AUTO_CODES, 80, "Yüksek uyum", tl.at(0, 641));
      s = seeder.step(s, { actor: "agent", kind: "stop", reason: "QUESTION_NOT_IN_BANK" }, tl.at(0, 650), { decision: "auto" });
      seeder.blocked(s, "question", "Do you have experience with event sourcing in production?", tl.at(0, 650));
    }
    {
      const at = tl.at(1, 660);
      let s = seeder.job({ ...autoSpec("Gringotts Bank", "Java Engineer"), site: "workday" }, at);
      s = seeder.evaluate(s, "auto", AUTO_CODES, 76, "Yüksek uyum", tl.at(1, 661));
      s = seeder.step(s, { actor: "agent", kind: "stop", reason: "LOGIN_REQUIRED" }, tl.at(1, 670), { decision: "auto" });
      seeder.blocked(s, "login", "Workday hesabıyla giriş istiyor", tl.at(1, 670));
    }
    {
      const at = tl.at(1, 700);
      let s = seeder.job(autoSpec("Weyland Systems", "Backend Developer"), at);
      s = seeder.evaluate(s, "auto", AUTO_CODES, 79, "Yüksek uyum", tl.at(1, 701));
      s = seeder.step(s, { actor: "agent", kind: "about_to_submit" }, tl.at(1, 710), { decision: "auto", mode: "real" });
      s = seeder.step(s, { actor: "system", kind: "submit_interrupted" }, tl.at(0, 480));
      seeder.blocked(s, "other", "Gönder'e basıldı ama onay ekranı kaydedilemedi (UNCERTAIN_SUBMIT)", tl.at(0, 480));
    }

    // --- dry run, suspicious, scored-not-yet-worked ----------------------------------------------
    {
      const at = tl.at(2, 620);
      let s = seeder.job(autoSpec("Hanso Foundation", "Software Engineer"), at);
      s = seeder.evaluate(s, "auto", AUTO_CODES, 83, "Yüksek uyum", tl.at(2, 621));
      updateApplication(db, profile, s.app.id, { mode: "dry" }, tl.at(2, 625));
      seeder.step(s, { actor: "agent", kind: "dry_prepared" }, tl.at(2, 630), { decision: "auto", mode: "dry" });
    }
    {
      const s = seeder.job({ site: "indeed", company: "Quick Cash Hiring", title: "Remote Backend Developer", location: "Remote", remote: "remote" }, tl.at(0, 660));
      seeder.step(s, { actor: "agent", kind: "mark_suspicious", reason: "OFF_PLATFORM_CONTACT" }, tl.at(0, 662));
    }
    {
      const s = seeder.job(autoSpec("Duff Bilişim", "Kıdemli Backend Geliştirici"), tl.at(0, 680));
      seeder.evaluate(s, "auto", AUTO_CODES, 73, "Uyum yüksek, sırada", tl.at(0, 681));
    }

    // --- site events ------------------------------------------------------------------------------
    const events: [string, "captcha" | "error" | "block" | "ok", string | null, number, number, number][] = [
      ["greenhouse", "ok", null, todayRun.id, 0, 495],
      ["indeed", "ok", null, todayRun.id, 0, 525],
      ["lever", "ok", null, todayRun.id, 0, 565],
      ["linkedin", "error", "Arama sonuçları yüklenmedi", todayRun.id, 0, 600],
      ["indeed", "captcha", "Başvuru formunda CAPTCHA", yesterdayRun.id, 1, 700],
    ];
    for (const [site, type, detail, runId, day, minutes] of events) {
      insertSiteEvent(db, { profile, site, type, detail, runId, now: tl.at(day, minutes) });
      counts.site_events++;
    }

    // --- mails: classified and matched (they move the application), unmatched, unprocessed ----------
    const mail = (n: number, from: string, subject: string, day: number, minutes: number) =>
      insertEmail(db, {
        profile,
        uid: n,
        uidvalidity: 1,
        messageId: `<seed-${n}@${from}>`,
        fromAddr: `no-reply@${from}`,
        fromDomain: from,
        subject,
        receivedAt: tl.at(day, minutes),
        text: `${subject}\n\n(örnek veri)`,
      });
    const matched = (
      email: ReturnType<typeof mail>,
      target: Seeded,
      mailClass: "received" | "rejected" | "interview" | "offer",
      confidence: number,
    ) => {
      classifyEmail(db, profile, email.id, {
        class: mailClass,
        confidence,
        applicationId: target.app.id,
        now: new Date(new Date(email.receivedAt).getTime() + 5 * MIN_MS),
      });
      advance(db, profile, target.app.id, { actor: "mail", kind: "mail", mailClass }, new Date(email.receivedAt), {}, email.id);
    };
    matched(mail(1, "contoso.example.test", "Başvurunuz alındı", 1, 640), received, "received", 0.97);
    matched(mail(2, "initech.example.test", "Interview invitation: Software Engineer", 2, 700), interview, "interview", 0.95);
    matched(mail(3, "umbrella.example.test", "Başvurunuz hakkında", 3, 650), rejected, "rejected", 0.9);
    const offerInterview = mail(4, "hooli.example.test", "Next steps: interview", 8, 700);
    matched(offerInterview, offer, "interview", 0.94);
    matched(mail(5, "hooli.example.test", "Your offer from Hooli", 1, 720), offer, "offer", 0.96);
    // owner-recorded correction without a mail
    advance(db, profile, seen.app.id, { actor: "user", kind: "user_set", status: "seen" }, tl.at(3, 600));
    // silent sweep for the 41-day-old application
    advance(db, profile, silent.app.id, { actor: "system", kind: "sweep_silent", now }, tl.at(0, 470), { lastMovementAt: tl.at(41, 609) });

    const unmatched = mail(6, "talentpool.example.test", "Yeni ilanlar sizin için", 1, 800);
    classifyEmail(db, profile, unmatched.id, { class: "other", confidence: 0.6, applicationId: null, note: "Hiçbir başvuruyla eşleşmedi", now: tl.at(1, 805) });
    const code = mail(7, "accounts.example.test", "Doğrulama kodunuz", 0, 590);
    classifyEmail(db, profile, code.id, { class: "verification", confidence: 0.99, applicationId: null, now: tl.at(0, 592) });
    mail(8, "gringotts.example.test", "Online değerlendirme daveti", 0, 700); // still unprocessed
    counts.emails = 8;
    upsertMailSync(db, profile, { uidvalidity: 1, lastUid: 8, lastSyncedAt: tl.at(0, 470), lastTestOkAt: tl.at(0, 470), lastError: null });

    // --- the run that is "today": ended -----------------------------------------------------------------
    endRun(db, profile, todayRun.id, {
      endReason: "no_jobs",
      counts: { found: 14, applied: 3, queued: 3, blocked: 2, skipped: 2 },
      now: tl.at(0, 720),
    });

    // --- green preflight (cache the dashboard shows) --------------------------------------------------
    // `run start` trusts this report, so a profile that could really apply never gets a made-up one.
    if (profile === SEED_PROFILE) {
      const report: PreflightReport = {
        ok: true,
        profile,
        problems: [],
        warnings: [],
        checked_at: tl.at(0, 460).toISOString(),
        checks: ["fields"],
        skipped: [],
      };
      kvSet(db, profile, PREFLIGHT_KV_KEY, report, tl.at(0, 460));
    }
  });

  return { ...counts };
}

export function seedProfile(db: Db, profile: string, scenario: Scenario, now: Date = new Date()) {
  if (scenario === "empty") return { scenario, profile, removed: clearProfileData(db, profile) };
  const seeded = seedFull(db, profile, now);
  const byStatus = db
    .prepare("SELECT status, COUNT(*) AS n FROM applications WHERE profile = ? GROUP BY status ORDER BY status")
    .all(profile)
    .map((r) => [String(r.status), Number(r.n)] as const);
  return { scenario, profile, seeded, by_status: Object.fromEntries(byStatus) };
}

export function register(program: Command): void {
  const dev = program.command("dev").description("Development helpers (fake data for the dashboard).");
  dev
    .command("seed")
    .description(
      "Fill (full) or clear (empty) one profile's rows in the database. In data/jat.db only the example profile; any other profile needs JAT_DB set to another file. Never touches profiles/.",
    )
    .addOption(new Option("--scenario <scenario>", "empty clears the profile's rows; full inserts fake data").choices(SCENARIOS).makeOptionMandatory())
    .option("--profile <name>", "profile name the rows belong to", SEED_PROFILE)
    .action((opts: { scenario: Scenario; profile: string }) => {
      if (!isValidProfileName(opts.profile)) {
        throw new CliError("INVALID_PROFILE_NAME", `invalid profile name ${JSON.stringify(opts.profile)}`);
      }
      assertSeedAllowed(opts.profile);
      printJson(seedProfile(getDb(), opts.profile, opts.scenario));
    });
}

