import { writeFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { markApplying } from "@/cli/commands/app";
import { blacklistAdd } from "@/cli/commands/blacklist";
import { limitsFor } from "@/cli/commands/limits";
import { recordSiteEvent } from "@/cli/commands/site";
import { type CliFixture, cliFixture, minutes, P, refusalOf } from "@/cli/testing";
import { approveQueued } from "@/io/dashboard/queue-actions";

/** `app applying` checks again what may have changed since prepare (RULES §5, §9). */

const code = (c: string) => expect.objectContaining({ code: c });
const SLOW = 120_000;

let fx: CliFixture;
beforeEach(() => {
  fx = cliFixture();
  fx.preflight();
});
afterEach(() => fx.cleanup());

describe("applying checks again what may have changed since prepare", () => {
  const prepared = (over: Parameters<CliFixture["posting"]>[0] = {}) => {
    const run = fx.start("real");
    const appId = fx.posting(over);
    const p = fx.ready(appId, run.run_id);
    return { run, appId, p };
  };

  it("a company the owner blacklisted during the wait", async () => {
    const { run, appId } = prepared({ company: "Acme" });
    await blacklistAdd(P, "company", "Acme");
    expect(refusalOf(() => fx.applying(appId, run.run_id))).toMatchObject({ code: "BLACKLISTED", details: { reason_code: "COMPANY_BLACKLISTED" } });
    expect(fx.app(appId)).toMatchObject({ status: "skipped", statusReason: "BLACKLISTED" });
  });

  it("a new current employer", async () => {
    const { run, appId } = prepared({ company: "Acme" });
    await fx.setProfile({ path: "current_employer", value: "Acme A.Ş." });
    expect(refusalOf(() => fx.applying(appId, run.run_id))).toMatchObject({ code: "BLACKLISTED", details: { reason_code: "CURRENT_EMPLOYER" } });
  });

  it("a site the owner switched off", async () => {
    const { run, appId } = prepared();
    expect(() => fx.applying(appId, run.run_id, { site: "kariyer_net" })).toThrow(code("SITE_DISABLED"));
    await fx.setProfile({ path: "sites.company_ats", value: "false" });
    for (const site of ["greenhouse", "company_ats", "company"]) {
      expect(() => fx.applying(appId, run.run_id, { site })).toThrow(code("SITE_DISABLED"));
    }
    expect(fx.app(appId).status).toBe("scored");
  });

  it("LinkedIn is search only by default, the site switched on or not: applying and limits check say the same", async () => {
    const { run, appId } = prepared();
    await fx.setProfile({ path: "sites.linkedin", value: "true" });
    expect(() => fx.applying(appId, run.run_id, { site: "linkedin" })).toThrow(code("SITE_SEARCH_ONLY"));
    expect(fx.app(appId).status).toBe("scored");
    const check = () => limitsFor(fx.db, P, { site: "linkedin", settings: fx.data().profile, now: minutes(5) });
    expect(check()).toEqual({ allowed: false, code: "SITE_SEARCH_ONLY", reason: "EASY_APPLY_OFF" });
    expect(fx.start("real", { now: minutes(6), force: true }).remaining.per_site.linkedin).toBe(0);
    // a closed site may not be searched either, so that is the answer then
    recordSiteEvent(fx.db, P, { site: "linkedin", type: "captcha", now: minutes(4) });
    expect(check()).toMatchObject({ code: "SITE_CLOSED_CAPTCHA" });
  });

  it("Glassdoor's form is Indeed's: its limit, pause and closure", () => {
    const { run, appId } = prepared();
    recordSiteEvent(fx.db, P, { site: "indeed", type: "captcha", now: minutes(1) });
    expect(() => fx.applying(appId, run.run_id, { site: "glassdoor" })).toThrow(code("SITE_CLOSED_CAPTCHA"));
    fx.preflight({ checked_at: minutes(24 * 60).toISOString() });
    const other = fx.start("real", { now: minutes(24 * 60), force: true });
    expect(fx.applying(appId, other.run_id, { site: "glassdoor", now: minutes(24 * 60 + 1) })).toMatchObject({ apply_site: "indeed" });
  });

  it("the minimum pause between two submits at one site", () => {
    const { run, appId } = prepared();
    fx.applying(appId, run.run_id, { now: minutes(5) });
    const next = fx.posting();
    fx.ready(next, run.run_id);
    expect(refusalOf(() => fx.applying(next, run.run_id, { now: minutes(6) }))).toMatchObject({ code: "PACING", details: { wait_seconds: 60 } });
    expect(fx.applying(next, run.run_id, { now: minutes(7) })).toMatchObject({ status: "applying" });
  });

  it("happy path: synced mail, an approved item and an automatic one, the pause kept → both applied", () => {
    const approved = fx.posting({ score: 60 });
    const auto = fx.posting();
    approveQueued(fx.db, P, approved, { now: minutes(-1) });
    fx.mailSync(minutes(-1));
    const run = fx.start("real", { synced: false });
    expect(run.resume.map((a) => a.application_id)).toEqual([auto]);
    expect(run.approved_queue.map((a) => a.application_id)).toEqual([approved]);
    for (const [i, appId] of [auto, approved].entries()) {
      const p = fx.ready(appId, run.run_id, minutes(10 * i + 1));
      writeFileSync(p.cover_path, "I build REST APIs in Java. I am applying for the Backend Developer role.");
      const wait = limitsFor(fx.db, P, { site: "greenhouse", settings: fx.data().profile, now: minutes(10 * i + 2), random: () => 1 });
      expect(wait).toMatchObject({ allowed: true, wait_seconds: 0 });
      fx.applying(appId, run.run_id, { now: minutes(10 * i + 2) });
      expect(fx.submitted(appId, p, { now: minutes(10 * i + 3) })).toMatchObject({ status: "applied", already: false });
    }
  });
});

describe("markApplying is the last gate", () => {
  it("a refusal that moves the row is stored although the command fails", async () => {
    const run = fx.start("real");
    const appId = fx.posting({ company: "Acme" });
    fx.ready(appId, run.run_id);
    await blacklistAdd(P, "company", "Acme");
    const r = fx.jat("app", "applying", P, "--app", String(appId), "--run", String(run.run_id), "--site", "greenhouse");
    expect(r).toMatchObject({ status: 2, json: { code: "BLACKLISTED", status: "skipped" } });
    expect(fx.app(appId).status).toBe("skipped");
    expect(() => markApplying(fx.db, P, fx.data(), { appId, runId: run.run_id, site: "greenhouse", now: minutes(9) })).toThrow(code("FINAL_STATUS"));
  }, SLOW);
});
