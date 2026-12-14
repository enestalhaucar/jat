import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  appendApplicationNote,
  applicationsByStatus,
  classifyEmail,
  countApplicationsToday,
  endRun,
  findJobByApplyUrl,
  findJobByCanonicalUrl,
  findJobByDedupeKey,
  getApplication,
  getApplicationByJob,
  getEmailByMessageId,
  getJob,
  getMailSync,
  insertApplication,
  insertBlockedItem,
  insertEmail,
  insertEvaluation,
  insertJob,
  insertRun,
  insertSiteEvent,
  insertStatusEvent,
  isUniqueViolation,
  kvDelete,
  kvGet,
  kvSet,
  latestEvaluation,
  latestRun,
  linkEmail,
  listBlockedItems,
  listEmails,
  listEvaluations,
  listJobs,
  listSiteEvents,
  listStatusEvents,
  localDayRange,
  openRuns,
  recordStatusChange,
  resolveBlockedItem,
  saveSyncedEmails,
  StaleWriteError,
  tx,
  updateApplication,
  updateJob,
  updateRun,
  upsertMailSync,
  type Job,
  type NewJob,
} from "@/io/db/repo";
import { openTempDb, type TempDb } from "@/io/db/repo/test-db";

let t: TempDb;
const P = "example";
const TZ = "Europe/Istanbul";

beforeEach(() => {
  t = openTempDb();
});

afterEach(() => {
  t.cleanup();
});

let seq = 0;
function addJob(over: Partial<NewJob> = {}): Job {
  seq++;
  return insertJob(t.db, {
    profile: P,
    sourceSite: "indeed",
    url: `https://indeed.example/jobs/${seq}?utm=x`,
    canonicalUrl: `https://indeed.example/jobs/${seq}`,
    company: "Acme Teknoloji A.Ş.",
    companyNorm: "acme",
    title: `Backend Developer ${seq}`,
    titleNorm: `backend developer ${seq}`,
    dedupeKey: `acme|backend developer ${seq}|istanbul`,
    ...over,
  });
}

describe("jobs", () => {
  it("round-trips every field and finds by dedupe key, canonical url and apply url", () => {
    const at = new Date("2026-12-14T09:00:00.000Z");
    const j = addJob({
      applyUrl: "https://boards.greenhouse.io/acme/jobs/9",
      ats: "greenhouse",
      location: "İstanbul, Türkiye (Hybrid)",
      locationNorm: "istanbul|tr",
      remoteType: "hybrid",
      postingLanguage: "en",
      rawText: "We are hiring",
      extracted: { required_years_min: 3, tech_stack: ["java"] },
      discoveredAt: at,
    });
    expect(j).toMatchObject({
      profile: P,
      applyUrl: "https://boards.greenhouse.io/acme/jobs/9",
      remoteType: "hybrid",
      extracted: { required_years_min: 3, tech_stack: ["java"] },
      discoveredAt: at.toISOString(),
      closed: false,
    });
    expect(getJob(t.db, P, j.id)).toEqual(j);
    expect(getJob(t.db, "other", j.id)).toBeUndefined();
    expect(findJobByDedupeKey(t.db, P, j.dedupeKey)?.id).toBe(j.id);
    expect(findJobByCanonicalUrl(t.db, P, j.canonicalUrl)?.id).toBe(j.id);
    expect(findJobByApplyUrl(t.db, P, "https://boards.greenhouse.io/acme/jobs/9")?.id).toBe(j.id);
    expect(findJobByApplyUrl(t.db, "other", "https://boards.greenhouse.io/acme/jobs/9")).toBeUndefined();
  });

  it("updates mutable fields and lists newest first", () => {
    const a = addJob({ discoveredAt: new Date("2026-12-13T09:00:00.000Z") });
    const b = addJob({ discoveredAt: new Date("2026-12-14T09:00:00.000Z") });
    const updated = updateJob(t.db, P, a.id, { closed: true, extracted: null, applyUrl: "https://x/apply" });
    expect(updated).toMatchObject({ closed: true, extracted: null, applyUrl: "https://x/apply", title: a.title });
    expect(listJobs(t.db, P).map((j) => j.id)).toEqual([b.id, a.id]);
    expect(listJobs(t.db, P, { since: new Date("2026-12-14T00:00:00.000Z") }).map((j) => j.id)).toEqual([b.id]);
    expect(() => updateJob(t.db, "other", a.id, { closed: false })).toThrow(/not found/);
  });
});

describe("evaluations", () => {
  it("keeps history and returns the last inserted as current", () => {
    const j = addJob();
    insertEvaluation(t.db, {
      jobId: j.id,
      profile: P,
      decision: "queue",
      reasonCodes: ["REMOTE_REGION_UNKNOWN"],
      createdAt: new Date("2026-12-14T10:00:00.000Z"),
    });
    const second = insertEvaluation(t.db, {
      jobId: j.id,
      profile: P,
      decision: "auto",
      score: 82,
      scoreReasons: "Strong Java match.",
      filters: { role: "pass" },
      // An earlier timestamp must not make it lose: insertion order wins.
      createdAt: new Date("2026-12-14T09:00:00.000Z"),
    });
    expect(latestEvaluation(t.db, P, j.id)).toEqual(second);
    expect(second).toMatchObject({ decision: "auto", score: 82, reasonCodes: [], filters: { role: "pass" } });
    expect(listEvaluations(t.db, P, j.id).map((e) => e.decision)).toEqual(["queue", "auto"]);
    expect(latestEvaluation(t.db, P, 9999)).toBeUndefined();
  });
});

describe("applications and status events", () => {
  it("creates the row with its initial event and records validated changes atomically", () => {
    const j = addJob();
    const t0 = new Date("2026-12-14T09:00:00.000Z");
    const app = insertApplication(t.db, { jobId: j.id, profile: P, status: "found", by: "agent", now: t0 });
    expect(app).toMatchObject({ status: "found", mode: "real", notes: [], createdAt: t0.toISOString() });
    expect(getApplicationByJob(t.db, P, j.id)?.id).toBe(app.id);

    const t1 = new Date("2026-12-14T09:05:00.000Z");
    const { application, event } = recordStatusChange(t.db, {
      applicationId: app.id,
      profile: P,
      from: "found",
      to: "blocked",
      statusReason: "UNCERTAIN_SUBMIT",
      by: "system",
      now: t1,
    });
    expect(application).toMatchObject({ status: "blocked", statusReason: "UNCERTAIN_SUBMIT", updatedAt: t1.toISOString() });
    expect(event).toMatchObject({ fromStatus: "found", toStatus: "blocked", reason: "UNCERTAIN_SUBMIT", by: "system" });
    expect(listStatusEvents(t.db, P, app.id).map((e) => [e.fromStatus, e.toStatus])).toEqual([
      [null, "found"],
      ["found", "blocked"],
    ]);
  });

  it("refuses a stale change and writes nothing", () => {
    const j = addJob();
    const app = insertApplication(t.db, { jobId: j.id, profile: P, status: "queued", by: "agent" });
    recordStatusChange(t.db, { applicationId: app.id, profile: P, from: "queued", to: "skipped", by: "user" });
    expect(() =>
      recordStatusChange(t.db, { applicationId: app.id, profile: P, from: "queued", to: "applying", by: "agent" }),
    ).toThrow(StaleWriteError);
    expect(getApplication(t.db, P, app.id)?.status).toBe("skipped");
    expect(listStatusEvents(t.db, P, app.id)).toHaveLength(2);
  });

  it("updates paths, answers, approval and appends notes", () => {
    const j = addJob();
    const app = insertApplication(t.db, { jobId: j.id, profile: P, status: "queued", by: "agent" });
    const approvedAt = new Date("2026-12-14T11:00:00.000Z");
    const u = updateApplication(t.db, P, app.id, {
      folder: "data/example/applications/2026-12-14-acme-1",
      cvTexPath: "cv.tex",
      cvPdfPath: "cv.pdf",
      cvBuildHash: "sha256:abc",
      coverPath: "cover.md",
      answers: { notice_period: "1 month" },
      evidencePath: "confirmation.png",
      applySite: "greenhouse",
      queueApproval: { at: approvedAt, by: "user" },
    });
    expect(u).toMatchObject({
      cvBuildHash: "sha256:abc",
      answers: { notice_period: "1 month" },
      applySite: "greenhouse",
      queueApprovedAt: approvedAt.toISOString(),
      queueApprovedBy: "user",
    });
    expect(applicationsByStatus(t.db, P, ["queued"], { approved: true }).map((a) => a.id)).toEqual([app.id]);
    expect(applicationsByStatus(t.db, P, ["queued"], { approved: false })).toEqual([]);

    const cleared = updateApplication(t.db, P, app.id, { queueApproval: null });
    expect(cleared.queueApprovedAt).toBeNull();

    appendApplicationNote(t.db, P, app.id, { text: "late 'received' mail ignored", by: "mail" });
    const n = appendApplicationNote(t.db, P, app.id, { text: "second" });
    expect(n.notes.map((x) => x.text)).toEqual(["late 'received' mail ignored", "second"]);
    expect(n.notes[0]?.by).toBe("mail");
  });

  it("lists by status, most recently updated first", () => {
    const a = insertApplication(t.db, {
      jobId: addJob().id,
      profile: P,
      status: "skipped",
      by: "agent",
      now: new Date("2026-12-14T08:00:00.000Z"),
    });
    const b = insertApplication(t.db, {
      jobId: addJob().id,
      profile: P,
      status: "queued",
      by: "agent",
      now: new Date("2026-12-14T09:00:00.000Z"),
    });
    insertApplication(t.db, { jobId: addJob().id, profile: P, status: "applied", by: "agent" });
    expect(applicationsByStatus(t.db, P, ["skipped", "queued"]).map((x) => x.id)).toEqual([b.id, a.id]);
    expect(applicationsByStatus(t.db, P, [])).toEqual([]);
    expect(applicationsByStatus(t.db, "other", ["queued"])).toEqual([]);
  });
});

describe("countApplicationsToday", () => {
  // Local day in Istanbul: 2026-12-13T21:00Z .. 2026-12-14T21:00Z.
  const now = new Date("2026-12-14T15:00:00.000Z");

  function attempt(opts: { at: Date; mode?: "real" | "dry"; site?: string; company?: string; applySite?: string }) {
    const j = addJob({ sourceSite: opts.site ?? "indeed", companyNorm: opts.company ?? "acme" });
    const app = insertApplication(t.db, {
      jobId: j.id,
      profile: P,
      status: "scored",
      mode: opts.mode ?? "real",
      applySite: opts.applySite ?? null,
      by: "agent",
      now: opts.at,
    });
    return app;
  }

  function apply(appId: number, at: Date, submitted = true) {
    recordStatusChange(t.db, { applicationId: appId, profile: P, from: "scored", to: "applying", by: "agent", now: at });
    if (submitted) {
      updateApplication(t.db, P, appId, { submittedAt: at }, at);
      recordStatusChange(t.db, { applicationId: appId, profile: P, from: "applying", to: "applied", by: "agent", now: at });
    }
  }

  it("counts submitted and in-flight real applications of the local day only", () => {
    apply(attempt({ at: now }).id, now);
    // In flight / uncertain: entered applying, never submitted.
    apply(attempt({ at: now }).id, new Date("2026-12-14T16:00:00.000Z"), false);
    // 23:59 local yesterday: not today.
    apply(attempt({ at: now }).id, new Date("2026-12-13T20:59:59.999Z"));
    // 00:00 local today: today.
    apply(attempt({ at: now }).id, new Date("2026-12-13T21:00:00.000Z"));
    // 00:00 local tomorrow: not today.
    apply(attempt({ at: now }).id, new Date("2026-12-14T21:00:00.000Z"));
    // Found and scored today but never attempted.
    attempt({ at: now });

    expect(countApplicationsToday(t.db, { profile: P, now, timeZone: TZ })).toBe(3);
    // The same instants in UTC put the boundary elsewhere.
    expect(countApplicationsToday(t.db, { profile: P, now, timeZone: "UTC" })).toBe(3);
    expect(countApplicationsToday(t.db, { profile: P, now: new Date("2026-12-14T22:00:00.000Z"), timeZone: TZ })).toBe(1);
  });

  it("excludes dry applications", () => {
    const dry = attempt({ at: now, mode: "dry" });
    recordStatusChange(t.db, { applicationId: dry.id, profile: P, from: "scored", to: "dry", by: "agent", now });
    // Even a dry row that somehow passed through applying is not counted.
    const dry2 = attempt({ at: now, mode: "dry" });
    apply(dry2.id, now);
    expect(countApplicationsToday(t.db, { profile: P, now, timeZone: TZ })).toBe(0);

    // A later real run on the dry job counts once it is attempted.
    updateApplication(t.db, P, dry.id, { mode: "real" }, now);
    recordStatusChange(t.db, { applicationId: dry.id, profile: P, from: "dry", to: "applying", by: "agent", now });
    expect(countApplicationsToday(t.db, { profile: P, now, timeZone: TZ })).toBe(1);
  });

  it("filters by site (apply_site, else source_site) and company", () => {
    apply(attempt({ at: now, site: "linkedin" }).id, now);
    apply(attempt({ at: now, site: "linkedin", applySite: "greenhouse" }).id, now);
    apply(attempt({ at: now, site: "indeed", company: "globex" }).id, now);
    expect(countApplicationsToday(t.db, { profile: P, now, timeZone: TZ, site: "linkedin" })).toBe(1);
    expect(countApplicationsToday(t.db, { profile: P, now, timeZone: TZ, site: "greenhouse" })).toBe(1);
    expect(countApplicationsToday(t.db, { profile: P, now, timeZone: TZ, companyNorm: "acme" })).toBe(2);
    expect(countApplicationsToday(t.db, { profile: P, now, timeZone: TZ, site: "indeed", companyNorm: "globex" })).toBe(1);
    expect(countApplicationsToday(t.db, { profile: "other", now, timeZone: TZ })).toBe(0);
  });
});

describe("runs", () => {
  it("starts, saves progress, ends and finds open runs", () => {
    const r1 = insertRun(t.db, { profile: P, mode: "dry", maxApplications: 15, now: new Date("2026-12-13T08:00:00.000Z") });
    const r2 = insertRun(t.db, { profile: P, mode: "real", now: new Date("2026-12-14T08:00:00.000Z") });
    expect(r1).toMatchObject({ mode: "dry", maxApplications: 15, counts: {}, cursor: null, endedAt: null });
    expect(updateRun(t.db, P, r2.id, { counts: { applied: 2 }, cursor: { site: "indeed", page: 3 } })).toMatchObject({
      counts: { applied: 2 },
      cursor: { site: "indeed", page: 3 },
    });
    expect(openRuns(t.db, P).map((r) => r.id)).toEqual([r2.id, r1.id]);
    const ended = endRun(t.db, P, r1.id, { endReason: "USAGE_LIMIT", counts: { queued: 1 }, now: new Date("2026-12-13T09:00:00.000Z") });
    expect(ended).toMatchObject({ endReason: "USAGE_LIMIT", endedAt: "2026-12-13T09:00:00.000Z", counts: { queued: 1 } });
    expect(openRuns(t.db, P).map((r) => r.id)).toEqual([r2.id]);
    expect(latestRun(t.db, P)?.id).toBe(r2.id);
    expect(latestRun(t.db, "other")).toBeUndefined();
  });
});

describe("blocked items", () => {
  it("adds, lists open ones oldest first and resolves once", () => {
    const j = addJob();
    const app = insertApplication(t.db, { jobId: j.id, profile: P, status: "blocked", by: "agent" });
    const q = insertBlockedItem(t.db, {
      profile: P,
      type: "question",
      applicationId: app.id,
      jobId: j.id,
      text: "Do you have a driving licence?",
      url: "https://x/apply",
      now: new Date("2026-12-14T09:00:00.000Z"),
    });
    const login = insertBlockedItem(t.db, { profile: P, type: "login", now: new Date("2026-12-14T10:00:00.000Z") });
    expect(listBlockedItems(t.db, P).map((b) => b.id)).toEqual([q.id, login.id]);
    expect(listBlockedItems(t.db, P, { applicationId: app.id }).map((b) => b.id)).toEqual([q.id]);

    const r = resolveBlockedItem(t.db, P, q.id, "answered", new Date("2026-12-14T12:00:00.000Z"));
    expect(r).toMatchObject({ resolution: "answered", resolvedAt: "2026-12-14T12:00:00.000Z" });
    const again = resolveBlockedItem(t.db, P, q.id, "something else");
    expect(again.resolution).toBe("answered");
    expect(listBlockedItems(t.db, P).map((b) => b.id)).toEqual([login.id]);
    expect(listBlockedItems(t.db, P, { state: "resolved" }).map((b) => b.id)).toEqual([q.id]);
    expect(listBlockedItems(t.db, P, { state: "all" })).toHaveLength(2);
  });
});

describe("site events", () => {
  it("lists a site's events since local day start, in order", () => {
    const run = insertRun(t.db, { profile: P, mode: "real" });
    const day = localDayRange(new Date("2026-12-14T15:00:00.000Z"), TZ);
    insertSiteEvent(t.db, { profile: P, site: "indeed", type: "error", now: new Date("2026-12-13T20:00:00.000Z") });
    const e1 = insertSiteEvent(t.db, { profile: P, site: "indeed", type: "error", runId: run.id, now: new Date("2026-12-13T21:00:00.000Z") });
    const e2 = insertSiteEvent(t.db, { profile: P, site: "indeed", type: "captcha", detail: "Cloudflare", now: new Date("2026-12-14T10:00:00.000Z") });
    const g = insertSiteEvent(t.db, { profile: P, site: "glassdoor", type: "ok", now: new Date("2026-12-14T09:00:00.000Z") });
    insertSiteEvent(t.db, { profile: "other", site: "indeed", type: "block", now: new Date("2026-12-14T10:00:00.000Z") });

    expect(listSiteEvents(t.db, { profile: P, site: "indeed", since: day.start }).map((e) => e.id)).toEqual([e1.id, e2.id]);
    expect(listSiteEvents(t.db, { profile: P, since: day.start, until: day.end }).map((e) => e.id)).toEqual([
      e1.id,
      g.id,
      e2.id,
    ]);
    expect(e2).toMatchObject({ type: "captcha", detail: "Cloudflare", runId: null });
    expect(e1.runId).toBe(run.id);
  });
});

describe("emails and mail_sync", () => {
  it("lists by processed state, classifies, links and finds unmatched", () => {
    const j = addJob();
    const app = insertApplication(t.db, { jobId: j.id, profile: P, status: "applied", by: "agent" });
    const m1 = insertEmail(t.db, {
      profile: P,
      uid: 10,
      uidvalidity: 7,
      messageId: "<a@acme>",
      fromAddr: "jobs@acme.example",
      fromDomain: "acme.example",
      subject: "Thanks for applying",
      receivedAt: new Date("2026-12-14T08:00:00.000Z"),
      text: "We received your application.",
    });
    const m2 = insertEmail(t.db, { profile: P, messageId: "<b@x>", receivedAt: new Date("2026-12-14T09:00:00.000Z") });
    expect(listEmails(t.db, P, { processed: false }).map((m) => m.id)).toEqual([m1.id, m2.id]);

    const c = classifyEmail(t.db, P, m1.id, {
      class: "received",
      confidence: 0.92,
      applicationId: app.id,
      now: new Date("2026-12-14T10:00:00.000Z"),
    });
    expect(c).toMatchObject({ class: "received", confidence: 0.92, applicationId: app.id, processedAt: "2026-12-14T10:00:00.000Z" });
    classifyEmail(t.db, P, m2.id, { class: "other", confidence: 0.4, applicationId: null, note: "low confidence" });

    expect(listEmails(t.db, P, { processed: false })).toEqual([]);
    expect(listEmails(t.db, P, { unmatched: true }).map((m) => m.id)).toEqual([m2.id]);
    expect(listEmails(t.db, P, { applicationId: app.id }).map((m) => m.id)).toEqual([m1.id]);

    linkEmail(t.db, P, m2.id, app.id);
    expect(listEmails(t.db, P, { unmatched: true })).toEqual([]);
    expect(getEmailByMessageId(t.db, P, "<b@x>")?.applicationId).toBe(app.id);
    expect(() => linkEmail(t.db, "other", m2.id, null)).toThrow(/not found/);
  });

  it("upserts mail_sync field by field", () => {
    expect(getMailSync(t.db, P)).toBeUndefined();
    upsertMailSync(t.db, P, { lastTestOkAt: new Date("2026-12-14T07:00:00.000Z") });
    const s = upsertMailSync(t.db, P, { uidvalidity: 7, lastUid: 100, lastError: "timeout" });
    expect(s).toEqual({
      profile: P,
      uidvalidity: 7,
      lastUid: 100,
      lastSyncedAt: null,
      lastTestOkAt: "2026-12-14T07:00:00.000Z",
      lastError: "timeout",
    });
    // UIDVALIDITY changed: the caller resets the cursor.
    expect(upsertMailSync(t.db, P, { uidvalidity: 8, lastUid: null, lastError: null })).toMatchObject({
      uidvalidity: 8,
      lastUid: null,
      lastTestOkAt: "2026-12-14T07:00:00.000Z",
      lastError: null,
    });
    expect(upsertMailSync(t.db, "fresh", {})).toMatchObject({ profile: "fresh", lastUid: null });
  });

  it("saves a sync batch and cursor together, skipping known message ids", () => {
    insertEmail(t.db, { profile: P, messageId: "<known@x>", receivedAt: new Date("2026-12-13T08:00:00.000Z") });
    const now = new Date("2026-12-14T12:00:00.000Z");
    const res = saveSyncedEmails(t.db, P, {
      uidvalidity: 7,
      lastUid: 12,
      now,
      emails: [
        { profile: P, uid: 11, uidvalidity: 7, messageId: "<known@x>", receivedAt: new Date("2026-12-13T08:00:00.000Z") },
        { profile: P, uid: 12, uidvalidity: 7, messageId: "<new@x>", receivedAt: new Date("2026-12-14T11:00:00.000Z") },
      ],
    });
    expect(res.skipped).toBe(1);
    expect(res.inserted.map((m) => m.messageId)).toEqual(["<new@x>"]);
    expect(getMailSync(t.db, P)).toMatchObject({ uidvalidity: 7, lastUid: 12, lastSyncedAt: now.toISOString() });
  });

  it("rolls the whole batch back when one mail is invalid, leaving the cursor alone", () => {
    upsertMailSync(t.db, P, { uidvalidity: 7, lastUid: 5 });
    expect(() =>
      saveSyncedEmails(t.db, P, {
        uidvalidity: 7,
        lastUid: 9,
        emails: [
          { profile: P, messageId: "<ok@x>", receivedAt: new Date("2026-12-14T11:00:00.000Z") },
          { profile: P, messageId: "<bad@x>", receivedAt: new Date("invalid") },
        ],
      }),
    ).toThrow();
    expect(getEmailByMessageId(t.db, P, "<ok@x>")).toBeUndefined();
    expect(getMailSync(t.db, P)?.lastUid).toBe(5);
  });
});

describe("kv", () => {
  it("sets, overwrites, reads and deletes JSON values per profile", () => {
    expect(kvGet(t.db, P, "preflight")).toBeUndefined();
    kvSet(t.db, P, "preflight", { ok: false, missing: ["name"] }, new Date("2026-12-14T09:00:00.000Z"));
    kvSet(t.db, P, "preflight", { ok: true, missing: [] }, new Date("2026-12-14T10:00:00.000Z"));
    expect(kvGet<{ ok: boolean }>(t.db, P, "preflight")).toEqual({
      value: { ok: true, missing: [] },
      updatedAt: "2026-12-14T10:00:00.000Z",
    });
    expect(kvGet(t.db, "other", "preflight")).toBeUndefined();
    expect(() => kvSet(t.db, P, "x", undefined)).toThrow();
    expect(kvDelete(t.db, P, "preflight")).toBe(true);
    expect(kvDelete(t.db, P, "preflight")).toBe(false);
  });
});

describe("tx", () => {
  it("rolls back everything on error and nests through savepoints", () => {
    expect(() =>
      tx(t.db, () => {
        addJob({ dedupeKey: "k1" });
        addJob({ dedupeKey: "k1" });
      }),
    ).toThrow();
    expect(findJobByDedupeKey(t.db, P, "k1")).toBeUndefined();
    expect(t.db.isTransaction).toBe(false);

    tx(t.db, () => {
      addJob({ dedupeKey: "outer" });
      try {
        tx(t.db, () => {
          addJob({ dedupeKey: "inner" });
          throw new Error("inner fails");
        });
      } catch {
        // the inner savepoint is rolled back; the outer transaction continues
      }
    });
    expect(findJobByDedupeKey(t.db, P, "outer")).toBeDefined();
    expect(findJobByDedupeKey(t.db, P, "inner")).toBeUndefined();
  });

  it("composes repository transactions inside a caller's transaction", () => {
    const j = addJob();
    tx(t.db, () => {
      const app = insertApplication(t.db, { jobId: j.id, profile: P, status: "found", by: "agent" });
      insertStatusEvent(t.db, { applicationId: app.id, profile: P, fromStatus: "found", toStatus: "found", by: "system" });
    });
    expect(listStatusEvents(t.db, P, getApplicationByJob(t.db, P, j.id)!.id)).toHaveLength(2);
  });

  it("reports duplicate inserts as unique violations", () => {
    addJob({ dedupeKey: "dup" });
    try {
      addJob({ dedupeKey: "dup" });
      expect.unreachable();
    } catch (err) {
      expect(isUniqueViolation(err)).toBe(true);
    }
  });
});
