import { describe, expect, it } from "vitest";
import { setupSteps } from "@/core/profile/checklist";
import type { PreflightIssue } from "@/core/profile/preflight";

const issue = (code: string, file: string, path = "", message_tr = `${code} ${path}`.trim()): PreflightIssue => ({ code, file, path, message_tr });
const ALL = ["fields", "cv", "mail"];
const states = (problems: PreflightIssue[], checks = ALL) =>
  Object.fromEntries(setupSteps({ problems, checks }).map((s) => [s.id, s.state]));

describe("setupSteps", () => {
  it("never checked: only the profile is known to be there", () => {
    const steps = setupSteps(undefined);
    expect(steps.map((s) => [s.id, s.state])).toEqual([
      ["profile", "done"],
      ["cv", "unknown"],
      ["fields", "unknown"],
      ["mail", "unknown"],
      ["sites", "unknown"],
    ]);
    expect(steps.every((s) => s.href.startsWith("/settings"))).toBe(true);
  });

  it("everything is done when a full preflight has no problems", () => {
    expect(states([])).toEqual({ profile: "done", cv: "done", fields: "done", mail: "done", sites: "done" });
  });

  it("puts each problem under the step where it is fixed, with a link to the field", () => {
    const steps = setupSteps({
      checks: ALL,
      problems: [
        issue("MISSING", "answers.yaml", "notice_period"),
        issue("ZERO_SALARY", "profile.yaml", "salary.TRY.net"),
        issue("MISSING", "profile.yaml", "email"),
        issue("NO_SITE_ENABLED", "profile.yaml", "sites"),
        issue("CV_MISSING", "cv/main.tex"),
        issue("MAIL_NOT_CONFIGURED", "ayse.env"),
      ],
    });
    const by = Object.fromEntries(steps.map((s) => [s.id, s]));
    expect(by.profile).toMatchObject({ state: "done", problems: [] });
    expect(by.cv).toMatchObject({ state: "missing", problems: ["CV_MISSING"], href: "/settings#cv" });
    expect(by.fields).toMatchObject({ state: "missing", href: "/settings#answers.notice_period" });
    expect(by.fields!.problems).toEqual(["MISSING notice_period", "ZERO_SALARY salary.TRY.net"]);
    expect(by.mail).toMatchObject({ state: "missing", problems: ["MISSING email", "MAIL_NOT_CONFIGURED"], href: "/settings#mail" });
    expect(by.sites).toMatchObject({ state: "missing", href: "/settings#sites" });
  });

  it("a check that did not run is unknown, not done", () => {
    expect(states([], ["fields"])).toEqual({ profile: "done", cv: "unknown", fields: "done", mail: "unknown", sites: "done" });
  });

  it("a missing or broken file is the profile's problem; a crashed check belongs to its step", () => {
    expect(states([issue("YAML_ERROR", "answers.yaml")])).toMatchObject({ profile: "missing", fields: "done" });
    expect(states([issue("CHECK_FAILED", "", "", '"mail" kontrolü çalışamadı: x')])).toMatchObject({ mail: "missing", profile: "done" });
    expect(states([issue("CHECK_FAILED", "", "", '"cv" kontrolü çalışamadı: x')])).toMatchObject({ cv: "missing", profile: "done" });
  });

  it("loses no problem: every one is listed under some step", () => {
    const problems = [issue("X", ""), issue("THRESHOLD_ORDER", "profile.yaml", "thresholds"), issue("NEW_CODE", "blacklist.yaml", "jobs.0")];
    expect(setupSteps({ problems, checks: ALL }).flatMap((s) => s.problems)).toHaveLength(3);
  });
});
