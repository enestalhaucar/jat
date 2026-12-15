import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prepareApp } from "@/cli/commands/app";
import { checkJob } from "@/cli/commands/job";
import { type CliFixture, cliFixture, minutes, P } from "@/cli/testing";
import { resolveUncertainSubmit } from "@/io/dashboard/application-actions";
import { approveQueued } from "@/io/dashboard/queue-actions";

/** The same job from two sites is applied to once (RULES §5). */

const code = (c: string) => expect.objectContaining({ code: c });

let fx: CliFixture;
beforeEach(() => {
  fx = cliFixture();
  fx.preflight();
});
afterEach(() => fx.cleanup());

const prepare = (appId: number, runId: number, now = minutes(1)) => prepareApp(fx.db, P, fx.data(), { appId, runId, now });

describe("the same job from two sites is applied to once", () => {
  const remote = { remote_type: "remote" as const, remote_allowed_regions: ["GLOBAL"], location: "Remote" };
  /** LinkedIn lists a city, the company page says remote; the extraction says remote for both. */
  const twins = () => [
    fx.posting({ company: "Acme A.Ş.", location: "İstanbul", extracted: remote, applyUrl: "https://acme.com/careers/1" }),
    fx.posting({ company: "ACME", location: "Remote", extracted: remote, applyUrl: "https://jobs.lever.co/acme/77" }),
  ] as const;

  it("prepare compares company, title and the extracted place with everything submitted", () => {
    const run = fx.start("real");
    const [a, b] = twins();
    const p = fx.ready(a, run.run_id);
    fx.applying(a, run.run_id);
    fx.submitted(a, p);
    expect(prepare(b, run.run_id, minutes(9))).toMatchObject({ skipped: true, code: "DUPLICATE", duplicate_of: { application_id: a } });
    expect(fx.app(b)).toMatchObject({ status: "skipped", statusReason: "DUPLICATE" });
  });

  it("applying compares again: both were prepared before the first was sent", () => {
    const run = fx.start("real");
    const [a, b] = twins();
    fx.ready(a, run.run_id);
    fx.ready(b, run.run_id);
    fx.applying(a, run.run_id);
    expect(() => fx.applying(b, run.run_id, { site: "lever", now: minutes(9) })).toThrow(code("DUPLICATE"));
    expect(fx.app(b)).toMatchObject({ status: "skipped", statusReason: "DUPLICATE" });
  });

  it("the same title in another city is the owner's decision, and their approval is enough", () => {
    const run = fx.start("real");
    const a = fx.posting({ company: "Acme" });
    const b = fx.posting({ company: "Acme", location: "Ankara", extracted: { location: "Ankara" } });
    fx.ready(a, run.run_id);
    fx.applying(a, run.run_id);
    expect(prepare(b, run.run_id, minutes(9))).toMatchObject({ skipped: true, status: "queued", code: "POSSIBLE_DUPLICATE" });
    expect(fx.app(b)).toMatchObject({ status: "queued", statusReason: "POSSIBLE_DUPLICATE", queueApprovedBy: null });

    approveQueued(fx.db, P, b, { now: minutes(10) });
    const p = fx.ready(b, run.run_id, minutes(11));
    fx.applying(b, run.run_id, { now: minutes(12) });
    expect(fx.submitted(b, p, { now: minutes(13) })).toMatchObject({ status: "applied" });
  });

  it.each(["received", "rejected", "interview"] as const)("a %s mail for the twin does not ask an approved item again", (mailClass) => {
    const run = fx.start("real");
    const a = fx.posting({ company: "Acme" });
    const b = fx.posting({ company: "Acme", location: "Ankara", extracted: { location: "Ankara" } });
    fx.ready(a, run.run_id);
    fx.applying(a, run.run_id);
    expect(prepare(b, run.run_id, minutes(7))).toMatchObject({ skipped: true, code: "POSSIBLE_DUPLICATE" });
    approveQueued(fx.db, P, b, { now: minutes(8) });
    fx.applyEvent(a, { actor: "mail", kind: "mail", mailClass }); // minute 9
    fx.ready(b, run.run_id, minutes(11));
    expect(fx.applying(b, run.run_id, { now: minutes(12) })).toMatchObject({ status: "applying" });
  });

  it("a twin that is sent again after the approval asks again", async () => {
    const run = fx.start("real");
    const a = fx.posting({ company: "Acme" });
    const b = fx.posting({ company: "Acme", location: "Ankara", extracted: { location: "Ankara" } });
    fx.ready(a, run.run_id);
    fx.applying(a, run.run_id);
    fx.stop(a, "OTHER_STOP");
    prepare(b, run.run_id, minutes(8));
    approveQueued(fx.db, P, b, { now: minutes(9) });
    await resolveUncertainSubmit(fx.db, P, a, "queued", { now: minutes(10) });
    approveQueued(fx.db, P, a, { now: minutes(11) });
    fx.applying(a, run.run_id, { now: minutes(12) });
    expect(prepare(b, run.run_id, minutes(13))).toMatchObject({ skipped: true, code: "POSSIBLE_DUPLICATE" });
  });

  it("a refused second press leaves the first one as sent", async () => {
    const run = fx.start("real");
    const [a, b] = twins();
    fx.ready(a, run.run_id);
    fx.applying(a, run.run_id);
    fx.stop(a, "OTHER_STOP");
    await resolveUncertainSubmit(fx.db, P, a, "queued", { now: minutes(10) });
    approveQueued(fx.db, P, a, { now: minutes(11) });
    fx.applying(a, run.run_id, { now: minutes(12) });
    fx.stop(a, "QUESTION_NOT_IN_BANK", "Shift work?", { now: minutes(13), submitRejected: true });
    expect(prepare(b, run.run_id, minutes(14))).toMatchObject({ skipped: true, code: "DUPLICATE" });
  });

  it("an approval given before the twin was sent does not cover it", () => {
    const run = fx.start("real");
    const b = fx.posting({ company: "Acme", score: 60, location: "Ankara", extracted: { location: "Ankara" } });
    approveQueued(fx.db, P, b, { now: minutes(0) });
    const a = fx.posting({ company: "Acme" });
    fx.ready(a, run.run_id);
    fx.applying(a, run.run_id);
    expect(prepare(b, run.run_id, minutes(9))).toMatchObject({ skipped: true, code: "POSSIBLE_DUPLICATE" });
    expect(fx.app(b).queueApprovedBy).toBeNull();
  });

  it("jobs that only share Indeed's form address are different jobs", () => {
    const run = fx.start("real");
    const form = "https://smartapply.indeed.com/beta/indeedapply/form/resume-selection";
    const [a, b] = [1, 2].map((n) => fx.posting({ url: `https://tr.indeed.com/viewjob?jk=a${n}`, applyUrl: form }));
    const p = fx.ready(a!, run.run_id);
    fx.applying(a!, run.run_id, { site: "indeed" });
    fx.submitted(a!, p);
    expect(prepare(b!, run.run_id, minutes(9))).toMatchObject({ skipped: false });
    expect(checkJob(fx.db, P, fx.data(), { url: form })).toMatchObject({ duplicate: false });
  });

  it.each([
    ["https://boards.greenhouse.io/acme/jobs/4012345", "https://job-boards.greenhouse.io/acme/jobs/4012345?gh_src=x"],
    ["https://boards.greenhouse.io/acme/jobs/4012345", "https://careers.acme.com/open-roles?gh_jid=4012345"],
    ["https://boards.greenhouse.io/acme/jobs/4012345", "https://boards.greenhouse.io/embed/job_app?for=acme&token=4012345"],
    ["https://jobs.lever.co/acme/6f1c2d3e-aaaa", "https://jobs.lever.co/acme/6f1c2d3e-aaaa/apply?lever-source=LinkedIn"],
    ["https://tr.indeed.com/viewjob?jk=ab12&from=serp", "https://www.indeed.com/viewjob?jk=ab12"],
    ["https://www.linkedin.com/jobs/view/4001/", "https://www.linkedin.com/jobs/search/?currentJobId=4001&keywords=java"],
    ["https://www.glassdoor.com/job-listing/backend-acme.htm?jl=1009&src=x", "https://www.glassdoor.com/job-listing/backend-acme-inc.htm?jl=1009"],
    ["https://jobs.ashbyhq.com/acme/0a1b-22", "https://jobs.ashbyhq.com/acme/0a1b-22/application"],
    [
      "https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/Istanbul/Backend-Developer_JR-100",
      "https://acme.wd5.myworkdayjobs.com/Careers/job/Istanbul/Backend-Developer_JR-100/apply/applyManually",
    ],
  ])("%s = %s", (first, second) => {
    const run = fx.start("real");
    // Different company names, so only the address can tell.
    const a = fx.posting({ company: "Acme", applyUrl: first });
    const b = fx.posting({ company: "Acme Hiring Partner", applyUrl: second });
    fx.ready(a, run.run_id);
    fx.applying(a, run.run_id);
    expect(prepare(b, run.run_id, minutes(9))).toMatchObject({ skipped: true, code: "DUPLICATE" });
    expect(checkJob(fx.db, P, fx.data(), { url: second })).toMatchObject({ duplicate: true });
  });
});
