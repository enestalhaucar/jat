import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addJob } from "@/cli/commands/job";
import { recordSiteEvent } from "@/cli/commands/site";
import { checkLimits } from "@/core/limits";
import { insertRun, listSiteEvents, recordStatusChange, updateApplication } from "@/io/db/repo";
import { openTempDb, type TempDb } from "@/io/db/repo/test-db";
import { lastSubmitAtSite, limitsInputFor } from "@/io/limits";
import { loadProfileOrThrow } from "@/io/profile/load";
import { runJat, type TempProfiles, useTempProfiles } from "@/io/profile/testing";

let tmp: TempProfiles;
let tdb: TempDb;
beforeEach(() => {
  tmp = useTempProfiles();
  tdb = openTempDb();
});
afterEach(() => {
  tdb.cleanup();
  tmp.cleanup();
});

const data = () => loadProfileOrThrow("example");
const mid = () => 0.5;

describe("site event → limits", () => {
  it("one captcha recorded through the CLI closes that site for the day (SITE_CLOSED_CAPTCHA)", () => {
    const r = runJat(["site", "event", "example", "--site", "indeed", "--type", "captcha", "--detail", "Cloudflare challenge"], tmp.profilesDir);
    expect(r).toMatchObject({ status: 0, json: { ok: true, site: "indeed", type: "captcha", detail: "Cloudflare challenge", run_id: null } });

    const now = new Date();
    expect(checkLimits(limitsInputFor(tdb.db, "example", "indeed", "acme", now, { random: mid }))).toMatchObject({
      allowed: false,
      code: "SITE_CLOSED_CAPTCHA",
    });
    expect(checkLimits(limitsInputFor(tdb.db, "example", "glassdoor", "acme", now, { random: mid }))).toMatchObject({ allowed: true });
  });

  it("three errors in a row close the site; an ok in between resets the streak", () => {
    const now = new Date("2026-12-14T12:00:00Z");
    const at = (min: number) => new Date(now.getTime() - min * 60_000);
    recordSiteEvent(tdb.db, "example", { site: "kariyer_net", type: "error", now: at(30) });
    recordSiteEvent(tdb.db, "example", { site: "kariyer_net", type: "error", now: at(20) });
    recordSiteEvent(tdb.db, "example", { site: "kariyer_net", type: "ok", now: at(15) });
    recordSiteEvent(tdb.db, "example", { site: "kariyer_net", type: "error", now: at(10) });
    const input = () => limitsInputFor(tdb.db, "example", "kariyer_net", "acme", now, { random: mid });
    expect(checkLimits(input())).toMatchObject({ allowed: true });
    recordSiteEvent(tdb.db, "example", { site: "kariyer_net", type: "error", now: at(5) });
    recordSiteEvent(tdb.db, "example", { site: "kariyer_net", type: "error", now: at(1) });
    expect(checkLimits(input())).toMatchObject({ allowed: false, code: "SITE_CLOSED_ERRORS" });
  });

  it("yesterday's captcha does not close today", () => {
    const now = new Date("2026-12-14T12:00:00Z");
    recordSiteEvent(tdb.db, "example", { site: "indeed", type: "captcha", now: new Date("2026-12-13T12:00:00Z") });
    expect(checkLimits(limitsInputFor(tdb.db, "example", "indeed", "acme", now, { random: mid }))).toMatchObject({ allowed: true });
  });

  it("validates the site, the type and the run id; links an existing run", () => {
    expect(() => recordSiteEvent(tdb.db, "example", { site: "Bad Site!", type: "ok" })).toThrow(
      expect.objectContaining({ code: "INVALID_SITE" }),
    );
    expect(() => recordSiteEvent(tdb.db, "example", { site: "indeed", type: "ok", runId: 42 })).toThrow(
      expect.objectContaining({ code: "RUN_NOT_FOUND" }),
    );
    const run = insertRun(tdb.db, { profile: "example", mode: "real" });
    expect(recordSiteEvent(tdb.db, "example", { site: "indeed", type: "block", runId: run.id })).toMatchObject({ run_id: run.id });
    expect(runJat(["site", "event", "example", "--site", "indeed", "--type", "boom"], tmp.profilesDir)).toMatchObject({
      status: 2,
      json: { code: "USAGE" },
    });
    expect(runJat(["site", "event", "example", "--site", "indeed", "--type", "ok", "--run", "x"], tmp.profilesDir)).toMatchObject({
      status: 2,
      json: { code: "INVALID_ID" },
    });
    expect(listSiteEvents(tdb.db, { profile: "example", since: new Date(0) })).toHaveLength(1);
  });

  it("the CLI cannot reopen a site: the type is refused and nothing is written", () => {
    recordSiteEvent(tdb.db, "example", { site: "indeed", type: "captcha" });
    expect(runJat(["site", "event", "example", "--site", "indeed", "--type", "reopened"], tmp.profilesDir)).toMatchObject({
      status: 2,
      json: { code: "USAGE" },
    });
    expect(() => recordSiteEvent(tdb.db, "example", { site: "indeed", type: "reopened" as "ok" })).toThrow(
      expect.objectContaining({ code: "INVALID_VALUE" }),
    );
    expect(listSiteEvents(tdb.db, { profile: "example", since: new Date(0) }).map((e) => e.type)).toEqual(["captcha"]);
    // No command module names the event, the reopening function or the dashboard module that writes it.
    const dir = path.resolve("src/cli");
    const sources = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
    const writers = sources.filter((f) => /type: "reopened"|reopenSite|site-actions/.test(readFileSync(path.join(dir, f), "utf8")));
    expect(writers).toEqual([]);
  });
});

describe("limitsInputFor", () => {
  it("counts today's real submit attempts by site and company and finds the last submit", () => {
    const now = new Date("2026-12-14T12:00:00Z");
    const add = (site: string, n: number, company: string) =>
      addJob(tdb.db, "example", data(), {
        site,
        url: `https://jobs.test/${site}/${n}`,
        company,
        title: `Backend Developer ${n}`,
        location: "İstanbul",
        now,
      }) as { job_id: number; application_id: number };
    const submit = (app: { application_id: number }, at: Date) => {
      recordStatusChange(tdb.db, { applicationId: app.application_id, profile: "example", from: "found", to: "scored", by: "agent", now: at });
      recordStatusChange(tdb.db, { applicationId: app.application_id, profile: "example", from: "scored", to: "applying", by: "agent", now: at });
    };
    submit(add("linkedin", 1, "Acme A.Ş."), new Date("2026-12-14T09:00:00Z"));
    submit(add("linkedin", 2, "Beta"), new Date("2026-12-14T10:00:00Z"));
    const dry = add("linkedin", 3, "Acme");
    updateApplication(tdb.db, "example", dry.application_id, { mode: "dry" });
    submit(dry, new Date("2026-12-14T11:00:00Z"));
    submit(add("indeed", 4, "Acme"), new Date("2026-12-13T10:00:00Z")); // yesterday (Istanbul)

    const input = limitsInputFor(tdb.db, "example", "linkedin", "acme", now);
    expect(input).toMatchObject({
      tz: "Europe/Istanbul",
      site: "linkedin",
      company_norm: "acme",
      counts: { today_total: 2, today_site: 2, today_company: 1 },
      site_events_today: [],
      limits: { daily_total: 15, per_company_per_day: 2 },
    });
    expect(input.last_submit_at_site?.toISOString()).toBe("2026-12-14T10:00:00.000Z");
    expect(lastSubmitAtSite(tdb.db, "example", "indeed")?.toISOString()).toBe("2026-12-13T10:00:00.000Z");
    expect(lastSubmitAtSite(tdb.db, "example", "glassdoor")).toBeNull();
  });
});
