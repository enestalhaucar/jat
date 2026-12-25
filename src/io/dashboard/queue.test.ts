import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seedProfile } from "@/cli/commands/dev-seed";
import { REASON_CODES, REASON_CODE_LABELS } from "@/core/rules/codes";
import { applicationsByStatus, getApplication, listStatusEvents } from "@/io/db/repo";
import { openTempDb, type TempDb } from "@/io/db/repo/test-db";
import { approveQueued, rejectQueued, unapproveQueued } from "@/io/dashboard/queue-actions";
import { listSkipped, loadBlocked, loadQueue } from "@/io/dashboard/queue";
import { useTempProfiles, type TempProfiles } from "@/io/profile/testing";

let t: TempDb;
let tp: TempProfiles;
beforeEach(() => {
  tp = useTempProfiles();
  t = openTempDb();
  seedProfile(t.db, "example", "full", new Date("2026-12-14T12:00:00.000Z"));
});
afterEach(() => {
  t.cleanup();
  tp.cleanup();
});

function idOf(company: string): number {
  return Number(t.db.prepare("SELECT a.id FROM applications a JOIN jobs j ON j.id = a.job_id WHERE j.company = ?").get(company)!.id);
}

describe("reason code labels", () => {
  it("every REASON_CODES value has a non-empty Turkish label", () => {
    for (const code of REASON_CODES) {
      expect(REASON_CODE_LABELS[code]?.trim(), code).toBeTruthy();
    }
  });
});

describe("loadQueue", () => {
  it("lists queued rows with score, reasons and labelled codes; approved first group", () => {
    const q = loadQueue(t.db, "example");
    expect(q.approved.length + q.pending.length).toBe(3);
    expect(q.approved).toHaveLength(1);
    const item = q.pending[0]!;
    expect(item.score).not.toBeNull();
    expect(item.scoreReasons).toBeTruthy();
    expect(item.reasonCodes.length).toBeGreaterThan(0);
    for (const c of item.reasonCodes) expect(c.label).not.toBe("");
    expect(item.postingUrl).toMatch(/^https?:/);
    // best score first
    const scores = q.pending.map((i) => i.score!);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
  });

  it("filters by score, site and text, sorts, and still counts the whole queue", () => {
    const all = loadQueue(t.db, "example");
    const rows = (f: Parameters<typeof loadQueue>[2]) => {
      const v = loadQueue(t.db, "example", f);
      return [...v.approved, ...v.pending];
    };
    const items = [...all.approved, ...all.pending];
    const top = Math.max(...items.map((i) => i.score!));
    expect(rows({ min: top }).map((i) => i.score)).toEqual([top]);
    expect(rows({ max: top - 1 })).toHaveLength(items.length - 1);
    expect(rows({ q: items[0]!.company.slice(0, 5) }).map((i) => i.company)).toContain(items[0]!.company);
    expect(rows({ site: items[0]!.site }).every((i) => i.site === items[0]!.site)).toBe(true);
    expect(loadQueue(t.db, "example", { min: 100, q: "nothing" })).toMatchObject({ approved: [], pending: [], total: 3, sites: all.sites });
    const times = loadQueue(t.db, "example", { sort: "date_asc" }).pending.map((i) => i.discoveredAt);
    expect([...times].sort()).toEqual(times);
  });

  it("keeps a posting without a score last, whichever way scores are sorted, and out of score filters", () => {
    const id = loadQueue(t.db, "example").pending[0]!.applicationId;
    t.db.prepare("UPDATE evaluations SET score = NULL WHERE job_id = (SELECT job_id FROM applications WHERE id = ?)").run(id);
    for (const sort of ["score_asc", "score_desc"] as const) expect(loadQueue(t.db, "example", { sort }).pending.at(-1)!.applicationId).toBe(id);
    expect(loadQueue(t.db, "example", { min: 0 }).pending.map((i) => i.applicationId)).not.toContain(id);
  });
});

describe("approve / unapprove", () => {
  it("approve writes queue_approved_by user and the approved filter returns it", () => {
    const id = loadQueue(t.db, "example").pending[0]!.applicationId;
    const before = applicationsByStatus(t.db, "example", ["queued"], { approved: true }).length;
    const out = approveQueued(t.db, "example", id);
    expect(out).toMatchObject({ ok: true });
    const app = getApplication(t.db, "example", id)!;
    expect(app.queueApprovedBy).toBe("user");
    expect(app.queueApprovedAt).not.toBeNull();
    const approved = applicationsByStatus(t.db, "example", ["queued"], { approved: true });
    expect(approved).toHaveLength(before + 1);
    expect(approved.map((a) => a.id)).toContain(id);
    expect(loadQueue(t.db, "example").approved.map((i) => i.applicationId)).toContain(id);
  });

  it("unapprove clears the approval", () => {
    const id = loadQueue(t.db, "example").approved[0]!.applicationId;
    expect(unapproveQueued(t.db, "example", id)).toMatchObject({ ok: true });
    const app = getApplication(t.db, "example", id)!;
    expect(app.queueApprovedAt).toBeNull();
    expect(app.queueApprovedBy).toBeNull();
  });

  it("approve and unapprove on a non-queued application error in Turkish and write nothing", () => {
    const id = idOf("Contoso"); // applied
    expect(approveQueued(t.db, "example", id)).toEqual({ ok: false, error: expect.stringContaining("kuyrukta değil") });
    expect(unapproveQueued(t.db, "example", id).ok).toBe(false);
    expect(getApplication(t.db, "example", id)!.queueApprovedAt).toBeNull();
    expect(approveQueued(t.db, "example", 999999)).toEqual({ ok: false, error: "Başvuru bulunamadı." });
  });

  it("does not touch another profile's application", () => {
    const id = loadQueue(t.db, "example").pending[0]!.applicationId;
    expect(approveQueued(t.db, "someone-else", id).ok).toBe(false);
    expect(getApplication(t.db, "example", id)!.queueApprovedAt).toBeNull();
  });
});

describe("rejectQueued", () => {
  it("moves to skipped with a status_event by user and a note", async () => {
    const id = loadQueue(t.db, "example").approved[0]!.applicationId;
    const out = await rejectQueued(t.db, "example", id);
    expect(out).toMatchObject({ ok: true });
    const app = getApplication(t.db, "example", id)!;
    expect(app.status).toBe("skipped");
    expect(app.statusReason).toBe("USER_SKIPPED");
    expect(app.queueApprovedAt).toBeNull();
    expect(app.notes.at(-1)!.text).toContain("reddetti");
    expect(listStatusEvents(t.db, "example", id).at(-1)).toMatchObject({ fromStatus: "queued", toStatus: "skipped", by: "user" });
    const row = listSkipped(t.db, "example").rows.find((r) => r.applicationId === id)!;
    expect(row.reasons).toEqual([{ code: "USER_SKIPPED", label: "profil sahibi atladı" }]);
  });

  it("refuses a non-queued application", async () => {
    const id = idOf("Contoso");
    expect((await rejectQueued(t.db, "example", id)).ok).toBe(false);
    expect(getApplication(t.db, "example", id)!.status).toBe("applied");
  });
});

describe("loadBlocked", () => {
  it("returns blocked applications with open items, labels and links", () => {
    const rows = loadBlocked(t.db, "example");
    expect(rows).toHaveLength(3);
    const question = rows.find((r) => r.company === "Massive Dynamic")!;
    expect(question.statusReasonLabel).toBe("bankada olmayan soru");
    expect(question.items[0]).toMatchObject({ type: "question" });
    expect(question.items[0]!.text).toContain("event sourcing");
    expect(question.postingUrl).toMatch(/^https?:/);
    expect(question.uncertainSubmit).toBe(false);
  });

  it("includes a blocked application that has no open item", () => {
    const id = idOf("Massive Dynamic");
    t.db.prepare("UPDATE blocked_items SET resolved_at = '2026-12-14T12:00:00.000Z', resolution = 'x' WHERE application_id = ?").run(id);
    const row = loadBlocked(t.db, "example").find((r) => r.applicationId === id)!;
    expect(row.items).toEqual([]);
    expect(row.statusReasonLabel).toBeTruthy();
  });
});

describe("listSkipped", () => {
  it("lists skipped rows newest first with Turkish reason labels", () => {
    const list = listSkipped(t.db, "example");
    expect(list.total).toBeGreaterThanOrEqual(5);
    const aperture = list.rows.find((r) => r.company === "Aperture Labs")!;
    expect(aperture.score).toBe(30);
    expect(aperture.reasons).toEqual([{ code: "SENIORITY_ABOVE_RANGE", label: REASON_CODE_LABELS.SENIORITY_ABOVE_RANGE }]);
    const dates = list.rows.map((r) => r.date);
    expect([...dates].sort().reverse()).toEqual(dates);
  });

  it("filters by code and by search", () => {
    const byCode = listSkipped(t.db, "example", { code: "ROLE_EXCLUDED" });
    expect(byCode.rows.map((r) => r.company)).toEqual(["Black Mesa"]);
    expect(listSkipped(t.db, "example", { q: "aperture" }).rows.map((r) => r.company)).toEqual(["Aperture Labs"]);
    expect(listSkipped(t.db, "example", { code: "NOPE" }).total).toBe(0);
    expect(byCode.codes.map((c) => c.code)).toContain("ROLE_EXCLUDED");
  });

  it("shows an unknown code raw", () => {
    const id = idOf("Black Mesa");
    t.db.prepare("UPDATE evaluations SET reason_codes_json = '[\"FUTURE_CODE\"]' WHERE job_id = (SELECT job_id FROM applications WHERE id = ?)").run(id);
    const row = listSkipped(t.db, "example", { code: "FUTURE_CODE" }).rows[0]!;
    expect(row.reasons).toEqual([{ code: "FUTURE_CODE", label: "FUTURE_CODE" }]);
  });

  it("falls back to the status reason when the evaluation has no codes", () => {
    const id = idOf("Black Mesa");
    t.db.prepare("UPDATE evaluations SET reason_codes_json = '[]' WHERE job_id = (SELECT job_id FROM applications WHERE id = ?)").run(id);
    t.db.prepare("UPDATE applications SET status_reason = 'USER_SKIPPED' WHERE id = ?").run(id);
    const row = listSkipped(t.db, "example", { code: "USER_SKIPPED" }).rows.find((r) => r.applicationId === id)!;
    expect(row.reasons[0]!.label).not.toBe("USER_SKIPPED");
  });

  it("filters and sorts by score", () => {
    const scores = listSkipped(t.db, "example", { min: 1, sort: "score_desc" }).rows.map((r) => r.score!);
    expect(scores.length).toBeGreaterThan(1);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
    expect(listSkipped(t.db, "example", { min: 30, max: 30 }).rows.every((r) => r.score === 30)).toBe(true);
  });

  it("paginates at 50", () => {
    const list = listSkipped(t.db, "example", { page: 99 });
    expect(list.page).toBe(list.pageCount);
    expect(list.pageSize).toBe(50);
  });
});
