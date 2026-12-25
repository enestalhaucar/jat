import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seedProfile } from "@/cli/commands/dev-seed";
import { openTempDb, type TempDb } from "@/io/db/repo/test-db";
import { loadApplicationDetail, listApplications, PAGE_SIZE } from "@/io/dashboard/applications";

let t: TempDb;
beforeEach(() => {
  t = openTempDb();
  seedProfile(t.db, "example", "full", NOW);
});
afterEach(() => t.cleanup());

const NOW = new Date("2026-12-14T12:00:00.000Z");

function idOf(company: string): number {
  const row = t.db.prepare("SELECT a.id FROM applications a JOIN jobs j ON j.id = a.job_id WHERE j.company = ?").get(company)!;
  return Number(row.id);
}

describe("listApplications", () => {
  it("lists newest first with label, site and score, scoped to the profile", () => {
    const list = listApplications(t.db, "example");
    expect(list.total).toBe(t.db.prepare("SELECT COUNT(*) AS n FROM applications WHERE profile = 'example'").get()!.n);
    expect(list.rows.length).toBeLessThanOrEqual(PAGE_SIZE);
    const dates = list.rows.map((r) => r.date);
    expect([...dates].sort().reverse()).toEqual(dates);
    const acme = list.rows.find((r) => r.company === "Acme Payments")!;
    expect(acme).toMatchObject({ site: "greenhouse", status: "applied", statusLabel: "başvuruldu", score: 86 });
    expect(list.sites).toContain("greenhouse");
    expect(listApplications(t.db, "nobody").total).toBe(0);
  });

  it("filters by status (multi), site, text and date range", () => {
    expect(new Set(listApplications(t.db, "example", { statuses: ["rejected", "offer"] }).rows.map((r) => r.status))).toEqual(
      new Set(["rejected", "offer"]),
    );
    expect(listApplications(t.db, "example", { statuses: ["nonsense"] }).total).toBe(listApplications(t.db, "example").total);
    const lever = listApplications(t.db, "example", { site: "lever" });
    expect(lever.rows.map((r) => r.company)).toEqual(["Globex"]);
    expect(listApplications(t.db, "example", { q: "acme pay" }).rows.map((r) => r.company)).toEqual(["Acme Payments"]);
    expect(listApplications(t.db, "example", { q: "100%" }).total).toBe(0);
    // 2026-12-14 local day: the three applications sent today
    const today = listApplications(t.db, "example", { from: "2026-12-14", to: "2026-12-14", statuses: ["applied"] });
    expect(today.rows.map((r) => r.company).sort()).toEqual(["Acme Payments", "Globex", "Northwind Teknoloji A.Ş."]);
    expect(listApplications(t.db, "example", { from: "2026-12-15" }).total).toBe(0);
    expect(listApplications(t.db, "example", { from: "not-a-date" }).total).toBe(listApplications(t.db, "example").total);
  });

  it("filters by score and sorts by score, date or company", () => {
    const high = listApplications(t.db, "example", { min: 80, sort: "score_desc" }).rows.map((r) => r.score!);
    expect(high.length).toBeGreaterThan(1);
    expect(high.every((s) => s >= 80)).toBe(true);
    expect([...high].sort((a, b) => b - a)).toEqual(high);
    const dates = listApplications(t.db, "example", { sort: "date_asc" }).rows.map((r) => r.date);
    expect([...dates].sort()).toEqual(dates);
    const names = listApplications(t.db, "example", { sort: "company" }).rows.map((r) => r.company.toLowerCase());
    expect(names[0]! <= names.at(-1)!).toBe(true);
  });

  it("paginates and clamps the page", () => {
    const all = listApplications(t.db, "example").total;
    const last = listApplications(t.db, "example", { page: 99 });
    expect(last.page).toBe(last.pageCount);
    expect(last.pageCount).toBe(Math.ceil(all / PAGE_SIZE));
  });
});

describe("loadApplicationDetail", () => {
  it("returns job, evaluation with labels, history newest first and targets", () => {
    const d = loadApplicationDetail(t.db, "example", idOf("Initech"))!;
    expect(d.job.company).toBe("Initech");
    expect(d.statusLabel).toBe("mülakat");
    expect(d.evaluation).toMatchObject({ score: 81, decisionLabel: "otomatik başvuru" });
    expect(d.evaluation!.reasonCodes[0]).toEqual({ code: "ROLE_PRIMARY", label: expect.any(String) });
    expect(d.evaluation!.reasonCodes[0]!.label).not.toBe("ROLE_PRIMARY");
    expect(d.history[0]).toMatchObject({ toLabel: "mülakat", by: "mail", byLabel: "e-posta" });
    expect(d.history.at(-1)).toMatchObject({ from: null, toLabel: "bulundu" });
    expect(d.targets.map((x) => x.status)).toContain("offer");
    expect(d.targets.map((x) => x.status)).not.toContain("blocked");
    expect(d.files).toEqual({ "cv.pdf": false, "cover.md": false, "answers.json": false, "confirmation.png": false, "job.json": false });
  });

  it("flags UNCERTAIN_SUBMIT with its blocked item and offers no status picker", () => {
    const d = loadApplicationDetail(t.db, "example", idOf("Weyland Systems"))!;
    expect(d.uncertainSubmit).toBe(true);
    expect(d.statusReasonLabel).toBe("gönderim belirsiz");
    expect(d.blocked).toHaveLength(1);
    expect(d.targets).toEqual([]);
    expect(loadApplicationDetail(t.db, "example", idOf("Massive Dynamic"))!.uncertainSubmit).toBe(false);
  });

  it("is null for a missing id or another profile", () => {
    expect(loadApplicationDetail(t.db, "example", 99999)).toBeNull();
    expect(loadApplicationDetail(t.db, "other", idOf("Initech"))).toBeNull();
  });
});
