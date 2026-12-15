import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seedProfile } from "@/cli/commands/dev-seed";
import { PREFLIGHT_KV_KEY } from "@/core/profile/preflight";
import { kvSet } from "@/io/db/repo";
import { openTempDb, type TempDb } from "@/io/db/repo/test-db";
import { loadOverview, runCommandText } from "@/io/dashboard/overview";
import { type TempProfiles, useTempProfiles } from "@/io/profile/testing";

let t: TempDb;
beforeEach(() => {
  t = openTempDb();
});
afterEach(() => t.cleanup());

const NOW = new Date("2026-12-14T12:00:00.000Z"); // 15:00 in Istanbul

describe("loadOverview", () => {
  it("is empty without data", () => {
    const data = loadOverview(t.db, "example", { now: NOW, dailyTotal: 15 });
    expect(data.today).toEqual({ applied: 0, queued: 0, blocked: 0, skipped: 0 });
    expect(data.totals).toEqual([]);
    expect(data.totalApplications).toBe(0);
    expect(data.lastRun).toBeNull();
    expect(data.preflight).toEqual({ state: "never" });
  });

  it("counts today and totals from the full seed", () => {
    seedProfile(t.db, "example", "full", NOW);
    const data = loadOverview(t.db, "example", { now: NOW, dailyTotal: 15 });
    expect(data.today.applied).toBe(3);
    expect(data.today.queued).toBe(3);
    expect(data.today.blocked).toBe(2);
    expect(data.today.skipped).toBe(2);
    expect(data.totals.find((x) => x.status === "applied")).toMatchObject({ label: "başvuruldu", count: 4 });
    expect(data.totals.find((x) => x.status === "blocked")?.label).toBe("takıldı");
    expect(data.totalApplications).toBe(data.totals.reduce((s, x) => s + x.count, 0));
    expect(data.lastRun).toMatchObject({ mode: "real", endReason: "no_jobs" });
    expect(data.preflight.state).toBe("ok");
  });

  it("does not count another profile's rows", () => {
    seedProfile(t.db, "other", "full", NOW);
    expect(loadOverview(t.db, "example", { now: NOW, dailyTotal: 15 }).totalApplications).toBe(0);
  });

  it("shows a red cached preflight with its problems and never runs checks", () => {
    kvSet(t.db, "example", PREFLIGHT_KV_KEY, {
      ok: false,
      profile: "example",
      problems: [{ code: "PLACEHOLDER", file: "profile.yaml", path: "name", message_tr: "name hâlâ şablon değeri" }],
      warnings: [],
      checked_at: "2026-12-14T08:00:00.000Z",
      checks: ["fields"],
      skipped: [],
    });
    const data = loadOverview(t.db, "example", { now: NOW, dailyTotal: null });
    expect(data.preflight).toEqual({
      state: "red",
      checkedAt: "2026-12-14T08:00:00.000Z",
      problems: [{ message: "name hâlâ şablon değeri", file: "profile.yaml", path: "name" }],
    });
  });
});

describe("setup checklist", () => {
  let tp: TempProfiles;
  beforeEach(() => {
    tp = useTempProfiles(["example"]);
  });
  afterEach(() => tp.cleanup());
  const cache = (checkedAt: Date) =>
    kvSet(t.db, "example", PREFLIGHT_KV_KEY, {
      ok: false,
      profile: "example",
      problems: [{ code: "CV_MISSING", file: "cv/main.tex", path: "", message_tr: "cv yok" }],
      warnings: [],
      checked_at: checkedAt.toISOString(),
      checks: ["fields", "cv"],
      skipped: ["mail"],
    });
  const setup = () => loadOverview(t.db, "example", { now: NOW, dailyTotal: 15 }).setup;
  const states = () => setup().steps.map((s) => s.state);

  it("comes from the cached preflight and is never computed on render", () => {
    expect(states()).toEqual(["done", "unknown", "unknown", "unknown", "unknown"]); // the example's fields are red, but nobody checked
    expect(setup().outdated).toBe(false);
    cache(new Date(Date.now() + 1000));
    expect(states()).toEqual(["done", "missing", "done", "unknown", "done"]);
    expect(setup().outdated).toBe(false);
  });

  it("says when the profile or the CV changed after the check", () => {
    cache(new Date(Date.now() - 60_000));
    expect(setup().outdated).toBe(true); // the temp copy of the files is newer
  });
});

describe("runCommandText", () => {
  it("builds the /jat-run command with the daily limit", () => {
    expect(runCommandText("enes", 15)).toBe("/jat-run enes — bugün en fazla 15 başvuru, kriterlere uyanlara başvur ve gönder");
  });
});
