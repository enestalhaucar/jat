import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb } from "@/io/db/client";
import { currentVersion, loadMigrations, migrate } from "@/io/db/migrate";
import {
  getApplication,
  insertApplication,
  insertEmail,
  insertEvaluation,
  insertJob,
  insertRun,
  insertSiteEvent,
  isCheckViolation,
  isForeignKeyViolation,
  isUniqueViolation,
  listEvaluations,
  listStatusEvents,
  recordStatusChange,
  type NewJob,
} from "@/io/db/repo";
import { openTempDb, type TempDb } from "@/io/db/repo/test-db";
import {
  ACTORS,
  APPLICATION_STATUSES,
  BLOCKED_TYPES,
  DECISIONS,
  MAIL_CLASSES,
  SITE_EVENT_TYPES,
  type SiteEventType,
} from "@/io/db/status-values";

let t: TempDb;

beforeEach(() => {
  t = openTempDb();
});

afterEach(() => {
  t.cleanup();
});

const P = "example";

function job(over: Partial<NewJob> = {}): NewJob {
  return {
    profile: P,
    sourceSite: "indeed",
    url: "https://indeed.example/jobs/1",
    canonicalUrl: "https://indeed.example/jobs/1",
    company: "Acme Teknoloji A.Ş.",
    companyNorm: "acme",
    title: "Backend Developer",
    titleNorm: "backend developer",
    dedupeKey: "acme|backend developer|istanbul",
    ...over,
  };
}

function expectThrow(fn: () => unknown, check: (err: unknown) => boolean): void {
  let caught: unknown;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  expect(caught, "expected the statement to fail").toBeDefined();
  expect(check(caught), String(caught)).toBe(true);
}

describe("0002_core migration", () => {
  it("creates every table and is a no-op when run again", () => {
    const tables = t.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all()
      .map((r) => r.name);
    expect(tables).toEqual([
      "applications",
      "blocked_items",
      "emails",
      "evaluations",
      "jobs",
      "kv",
      "mail_sync",
      "runs",
      "schema_migrations",
      "site_events",
      "status_events",
    ]);
    expect(currentVersion(t.db)).toBe(5);
    expect(migrate(t.db).applied).toEqual([]);

    // A second connection to the same file migrates nothing and keeps the data.
    insertJob(t.db, job());
    const again = openDb(t.file);
    expect(migrate(again).applied).toEqual([]);
    expect(again.prepare("SELECT COUNT(*) AS n FROM jobs").get()).toEqual({ n: 1 });
    again.close();
  });

  it("is followed by the later bundled migrations", () => {
    expect(loadMigrations().map((m) => m.name)).toEqual(["init", "core", "site_reopened", "submit_safety", "applied_elsewhere"]);
  });
});

describe("unique constraints", () => {
  it("refuses a second job with the same dedupe_key in a profile", () => {
    insertJob(t.db, job());
    expectThrow(
      () => insertJob(t.db, job({ url: "https://linkedin.example/2", canonicalUrl: "https://linkedin.example/2" })),
      isUniqueViolation,
    );
  });

  it("refuses a second job with the same canonical_url in a profile", () => {
    insertJob(t.db, job());
    expectThrow(() => insertJob(t.db, job({ dedupeKey: "other" })), isUniqueViolation);
  });

  it("allows the same job in another profile", () => {
    insertJob(t.db, job());
    expect(insertJob(t.db, job({ profile: "other" })).profile).toBe("other");
  });

  it("refuses a duplicate message_id per profile", () => {
    const mail = { profile: P, messageId: "<m1@example>", receivedAt: new Date("2026-12-14T08:00:00Z") };
    insertEmail(t.db, mail);
    expectThrow(() => insertEmail(t.db, mail), isUniqueViolation);
    expect(insertEmail(t.db, { ...mail, profile: "other" }).profile).toBe("other");
  });

  it("allows one application per job", () => {
    const j = insertJob(t.db, job());
    insertApplication(t.db, { jobId: j.id, profile: P, status: "found", by: "agent" });
    expectThrow(() => insertApplication(t.db, { jobId: j.id, profile: P, status: "found", by: "agent" }), isUniqueViolation);
  });
});

describe("foreign keys (RESTRICT, evaluations CASCADE)", () => {
  it("refuses a child row pointing at another profile's job", () => {
    const j = insertJob(t.db, job());
    expectThrow(
      () => insertApplication(t.db, { jobId: j.id, profile: "other", status: "found", by: "agent" }),
      isForeignKeyViolation,
    );
    expectThrow(() => insertEvaluation(t.db, { jobId: j.id, profile: "other", decision: "skip" }), isForeignKeyViolation);
  });

  it("refuses deleting a job that has an application, and the history of an application", () => {
    const j = insertJob(t.db, job());
    const app = insertApplication(t.db, { jobId: j.id, profile: P, status: "found", by: "agent" });
    expectThrow(() => t.db.prepare("DELETE FROM jobs WHERE id = ?").run(j.id), isForeignKeyViolation);
    expectThrow(() => t.db.prepare("DELETE FROM applications WHERE id = ?").run(app.id), isForeignKeyViolation);
  });

  it("refuses deleting an email that a status event cites", () => {
    const j = insertJob(t.db, job());
    const app = insertApplication(t.db, { jobId: j.id, profile: P, status: "applied", by: "agent" });
    const mail = insertEmail(t.db, { profile: P, messageId: "<r@x>", receivedAt: new Date() });
    recordStatusChange(t.db, {
      applicationId: app.id,
      profile: P,
      from: "applied",
      to: "rejected",
      by: "mail",
      emailId: mail.id,
    });
    expectThrow(() => t.db.prepare("DELETE FROM emails WHERE id = ?").run(mail.id), isForeignKeyViolation);
  });

  it("deletes a job's evaluations with the job (derived data)", () => {
    const j = insertJob(t.db, job());
    insertEvaluation(t.db, { jobId: j.id, profile: P, decision: "skip", reasonCodes: ["ROLE_EXCLUDED"] });
    t.db.prepare("DELETE FROM jobs WHERE id = ?").run(j.id);
    expect(listEvaluations(t.db, P, j.id)).toEqual([]);
  });
});

describe("0003_site_reopened migration", () => {
  it("keeps every site event, its id, its run link and the index of a database in use", () => {
    const file = path.join(path.dirname(t.file), "v2.db");
    const db = openDb(file);
    const all = loadMigrations();
    migrate(db, all.filter((m) => m.version <= 2));
    const v3 = all.filter((m) => m.version <= 3);
    const run = insertRun(db, { profile: P, mode: "real" });
    const add = (type: SiteEventType, runId: number | null, at: string) =>
      insertSiteEvent(db, { profile: P, site: "indeed", type, detail: `${type} detayı`, runId, now: new Date(at) });
    const gone = add("ok", null, "2026-12-14T08:00:00.000Z");
    db.prepare("DELETE FROM site_events WHERE id = ?").run(gone.id); // ids do not have to start at 1
    add("error", run.id, "2026-12-14T09:00:00.000Z");
    add("captcha", run.id, "2026-12-14T10:00:00.000Z");
    expectThrow(() => add("reopened", null, "2026-12-14T11:00:00.000Z"), isCheckViolation);
    const rows = () => db.prepare("SELECT * FROM site_events ORDER BY id").all();
    const before = rows();
    expect(before).toHaveLength(2);

    expect(migrate(db, v3).applied).toEqual([3]);
    expect(rows()).toEqual(before);
    expect(add("reopened", null, "2026-12-14T11:00:00.000Z").id).toBe(before.at(-1)!.id as number + 1);
    expect(migrate(db, v3).applied).toEqual([]);

    expect(db.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'site_events%' ORDER BY name").all().map((r) => r.name)).toEqual([
      "site_events",
      "site_events_profile_site_created",
    ]);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    expectThrow(() => db.prepare("DELETE FROM runs WHERE id = ?").run(run.id), isForeignKeyViolation);
    db.close();
  });
});

describe("CHECK constraints match status-values.ts", () => {
  function insertRaw(sql: string, ...params: (string | number | null)[]) {
    return t.db.prepare(sql).run(...params);
  }

  it("accepts every application status and refuses an unknown or Turkish one", () => {
    const j = insertJob(t.db, job());
    const app = insertApplication(t.db, { jobId: j.id, profile: P, status: "found", by: "agent" });
    for (const s of APPLICATION_STATUSES) {
      t.db.prepare("UPDATE applications SET status = ? WHERE id = ?").run(s, app.id);
      insertRaw(
        `INSERT INTO status_events (application_id, profile, from_status, to_status, "by", created_at)
         VALUES (?, ?, ?, ?, 'system', ?)`,
        app.id,
        P,
        s,
        s,
        new Date().toISOString(),
      );
    }
    for (const bad of ["takıldı", "approved", ""]) {
      expectThrow(() => t.db.prepare("UPDATE applications SET status = ? WHERE id = ?").run(bad, app.id), isCheckViolation);
    }
  });

  it("accepts every value of the other enumerations", () => {
    const now = new Date().toISOString();
    const j = insertJob(t.db, job());
    for (const d of DECISIONS) {
      insertRaw("INSERT INTO evaluations (job_id, profile, decision, created_at) VALUES (?, ?, ?, ?)", j.id, P, d, now);
    }
    for (const ty of BLOCKED_TYPES) {
      insertRaw("INSERT INTO blocked_items (profile, type, created_at) VALUES (?, ?, ?)", P, ty, now);
    }
    for (const ty of SITE_EVENT_TYPES) {
      insertRaw("INSERT INTO site_events (profile, site, type, created_at) VALUES (?, 'indeed', ?, ?)", P, ty, now);
    }
    MAIL_CLASSES.forEach((c, i) => {
      insertRaw(
        "INSERT INTO emails (profile, message_id, received_at, class) VALUES (?, ?, ?, ?)",
        P,
        `<c${i}@x>`,
        now,
        c,
      );
    });
    const app = insertApplication(t.db, { jobId: j.id, profile: P, status: "found", by: "agent" });
    for (const a of ACTORS) {
      insertRaw(
        `INSERT INTO status_events (application_id, profile, to_status, "by", created_at) VALUES (?, ?, 'found', ?, ?)`,
        app.id,
        P,
        a,
        now,
      );
    }
    expectThrow(
      () => insertRaw("INSERT INTO site_events (profile, site, type, created_at) VALUES (?, 'x', 'warn', ?)", P, now),
      isCheckViolation,
    );
  });

  it("refuses timestamps that are not toISOString() UTC", () => {
    for (const bad of ["2026-12-14 09:00:00", "2026-12-14T12:00:00+03:00", "2026-12-14T09:00:00Z"]) {
      expectThrow(
        () => insertRaw("INSERT INTO runs (profile, mode, started_at) VALUES (?, 'real', ?)", P, bad),
        isCheckViolation,
      );
    }
  });

  it("refuses queue approval by anyone but the user, or half an approval", () => {
    const j = insertJob(t.db, job());
    const app = insertApplication(t.db, { jobId: j.id, profile: P, status: "queued", by: "agent" });
    const now = new Date().toISOString();
    expectThrow(
      () =>
        t.db
          .prepare("UPDATE applications SET queue_approved_at = ?, queue_approved_by = 'agent' WHERE id = ?")
          .run(now, app.id),
      isCheckViolation,
    );
    expectThrow(
      () => t.db.prepare("UPDATE applications SET queue_approved_at = ? WHERE id = ?").run(now, app.id),
      isCheckViolation,
    );
  });

  it("refuses invalid JSON", () => {
    expectThrow(
      () => insertRaw("INSERT INTO kv (profile, key, value_json, updated_at) VALUES (?, 'k', '{', ?)", P, new Date().toISOString()),
      isCheckViolation,
    );
  });
});

describe("0004_submit_safety migration", () => {
  it("adds the columns to a database in use; old events count as submits that were not refused", () => {
    const db = openDb(path.join(path.dirname(t.file), "v3.db"));
    migrate(db, loadMigrations().filter((m) => m.version <= 3));
    const j = insertJob(db, job());
    db.prepare(
      `INSERT INTO applications (id, job_id, profile, status, created_at, updated_at)
       VALUES (1, ?, ?, 'applying', '2026-12-14T09:00:00.000Z', '2026-12-14T09:00:00.000Z')`,
    ).run(j.id, P);
    db.prepare(
      `INSERT INTO status_events (application_id, profile, to_status, "by", created_at) VALUES (1, ?, 'applying', 'agent', '2026-12-14T09:00:00.000Z')`,
    ).run(P);
    expect(migrate(db, loadMigrations().filter((m) => m.version <= 4)).applied).toEqual([4]);
    expect(listStatusEvents(db, P, 1)).toMatchObject([{ toStatus: "applying", submitRejected: false }]);
    expect(db.prepare("SELECT cv_pdf_hash FROM applications").get()).toEqual({ cv_pdf_hash: null });
    db.close();
  });
});

describe("0005_applied_elsewhere migration", () => {
  it("adds an empty column to a database in use, also while another connection has it open", () => {
    const file = path.join(path.dirname(t.file), "v4.db");
    const db = openDb(file);
    migrate(db, loadMigrations().filter((m) => m.version <= 4));
    const j = insertJob(db, job());
    db.prepare(
      `INSERT INTO applications (id, job_id, profile, status, submitted_at, created_at, updated_at)
       VALUES (1, ?, ?, 'applied', '2026-12-14T09:05:00.000Z', '2026-12-14T09:00:00.000Z', '2026-12-14T09:05:00.000Z')`,
    ).run(j.id, P);
    const panel = openDb(file);
    const read = panel.prepare("SELECT * FROM applications WHERE id = 1");
    const before = read.get();

    expect(migrate(db).applied).toEqual([5]);
    expect(read.get()).toEqual({ ...before, applied_elsewhere_at: null });
    // The build that does not know the column goes on writing.
    panel.prepare("UPDATE applications SET status = 'seen' WHERE id = 1").run();
    expect(getApplication(db, P, 1)).toMatchObject({ status: "seen", appliedElsewhereAt: null });
    expectThrow(() => db.prepare("UPDATE applications SET applied_elsewhere_at = '2026-12-01'").run(), isCheckViolation);
    panel.close();
    db.close();
  });
});
