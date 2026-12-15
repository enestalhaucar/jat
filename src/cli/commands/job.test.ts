import { writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addJob, checkJob } from "@/cli/commands/job";
import { blacklistAdd } from "@/cli/commands/blacklist";
import { getJob, listStatusEvents, updateJob } from "@/io/db/repo";
import { openTempDb, type TempDb } from "@/io/db/repo/test-db";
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

const LINKEDIN = {
  site: "linkedin",
  url: "https://tr.linkedin.com/jobs/view/4001/?refId=abc&trk=public",
  company: "Acme Teknoloji A.Ş.",
  title: "Backend Developer",
  location: "Istanbul, Türkiye (Hybrid)",
};

describe("job add", () => {
  it("inserts the job and a found application by the agent", () => {
    const r = addJob(tdb.db, "example", data(), { ...LINKEDIN, rawText: "We build Java services." });
    expect(r).toMatchObject({
      duplicate: false,
      blocked: false,
      application_status: "found",
      canonical_url: "https://linkedin.com/jobs/view/4001",
      dedupe_key: "acme|backend developer|istanbul",
    });
    if (r.duplicate || r.blocked) throw new Error("expected an insert");
    const job = getJob(tdb.db, "example", r.job_id)!;
    expect(job).toMatchObject({ sourceSite: "linkedin", companyNorm: "acme", rawText: "We build Java services." });
    expect(listStatusEvents(tdb.db, "example", r.application_id)).toMatchObject([
      { fromStatus: null, toStatus: "found", by: "agent" },
    ]);
  });

  it("same job from LinkedIn and a company page (Istanbul, Türkiye (Hybrid) vs İstanbul) → duplicate", () => {
    const first = addJob(tdb.db, "example", data(), LINKEDIN);
    const second = addJob(tdb.db, "example", data(), {
      site: "company_ats",
      url: "https://careers.acme.com/jobs/backend-developer",
      company: "ACME",
      title: "Backend Developer (Hybrid)",
      location: "İstanbul",
    });
    expect(second).toMatchObject({
      duplicate: true,
      match: "dedupe_key",
      job_id: (first as { job_id: number }).job_id,
      application_status: "found",
    });
  });

  it("the same URL with other tracking parameters → duplicate by canonical URL", () => {
    addJob(tdb.db, "example", data(), LINKEDIN);
    const again = addJob(tdb.db, "example", data(), {
      ...LINKEDIN,
      url: "https://www.linkedin.com/jobs/view/4001?trk=other",
      title: "Different Title",
    });
    expect(again).toMatchObject({ duplicate: true, match: "canonical_url" });
  });

  it("a URL another job already uses as apply_url → duplicate", () => {
    const first = addJob(tdb.db, "example", data(), LINKEDIN) as { job_id: number };
    updateJob(tdb.db, "example", first.job_id, { applyUrl: "https://boards.greenhouse.io/acme/jobs/9" });
    const r = addJob(tdb.db, "example", data(), {
      site: "greenhouse",
      url: "https://boards.greenhouse.io/acme/jobs/9?gh_src=li",
      company: "Acme",
      title: "Software Engineer, Backend",
      location: "Istanbul",
    });
    expect(r).toMatchObject({ duplicate: true, match: "apply_url", job_id: first.job_id });
  });

  it("blacklisted company → blocked, nothing inserted", async () => {
    await blacklistAdd("example", "company", "Acme");
    const r = addJob(tdb.db, "example", data(), LINKEDIN);
    expect(r).toEqual({ duplicate: false, blocked: true, code: "COMPANY_BLACKLISTED", detail: "Acme" });
    expect(checkJob(tdb.db, "example", data(), { url: LINKEDIN.url })).toEqual({ duplicate: false, blocked: false });
  });

  it("current employer → blocked", () => {
    const r = addJob(tdb.db, "example", data(), { ...LINKEDIN, company: "Şu Anki Şirket" });
    expect(r).toMatchObject({ blocked: true, code: "CURRENT_EMPLOYER" });
  });

  it("blacklisted job URL and keyword → blocked", async () => {
    await blacklistAdd("example", "job", "https://linkedin.com/jobs/view/4001", "red");
    expect(addJob(tdb.db, "example", data(), LINKEDIN)).toMatchObject({ blocked: true, code: "JOB_BLACKLISTED", detail: "red" });
    expect(
      addJob(tdb.db, "example", data(), { ...LINKEDIN, url: "https://kariyer.net/is-ilani/1", title: "Backend Staj Programı", rawText: null }),
    ).toMatchObject({ blocked: true, code: "KEYWORD_BLACKLISTED" });
    expect(
      addJob(tdb.db, "example", data(), { ...LINKEDIN, url: "https://kariyer.net/is-ilani/2", rawText: "Komisyonlu çalışma" }),
    ).toMatchObject({ blocked: true, code: "KEYWORD_BLACKLISTED" });
  });

  it("a duplicate is answered before the blacklist", async () => {
    addJob(tdb.db, "example", data(), LINKEDIN);
    await blacklistAdd("example", "company", "Acme");
    expect(addJob(tdb.db, "example", data(), LINKEDIN)).toMatchObject({ duplicate: true });
  });

  it("refuses a non-http URL, a bad site and empty names", () => {
    expect(() => addJob(tdb.db, "example", data(), { ...LINKEDIN, url: "javascript:alert(1)" })).toThrow(
      expect.objectContaining({ code: "INVALID_URL" }),
    );
    expect(() => addJob(tdb.db, "example", data(), { ...LINKEDIN, site: "../x" })).toThrow(
      expect.objectContaining({ code: "INVALID_SITE" }),
    );
    expect(() => addJob(tdb.db, "example", data(), { ...LINKEDIN, company: "  " })).toThrow(
      expect.objectContaining({ code: "INVALID_VALUE" }),
    );
  });
});

describe("job check", () => {
  it("finds a known URL or apply URL without inserting; unknown URLs are clear", () => {
    const first = addJob(tdb.db, "example", data(), LINKEDIN) as { job_id: number };
    updateJob(tdb.db, "example", first.job_id, { applyUrl: "https://jobs.lever.co/acme/1" });
    expect(checkJob(tdb.db, "example", data(), { url: "https://jobs.lever.co/acme/1/?lever-source=x" })).toMatchObject({
      duplicate: true,
      match: "apply_url",
      job_id: first.job_id,
    });
    expect(checkJob(tdb.db, "example", data(), { url: "https://jobs.lever.co/acme/1", excludeJobId: first.job_id })).toEqual({
      duplicate: false,
      blocked: false,
    });
    expect(checkJob(tdb.db, "example", data(), { url: "https://jobs.lever.co/other/2" })).toEqual({ duplicate: false, blocked: false });
  });

  it("with company and title checks the cross-site key and the company blacklist", () => {
    addJob(tdb.db, "example", data(), LINKEDIN);
    expect(
      checkJob(tdb.db, "example", data(), { url: "https://acme.com/c/1", company: "Acme A.Ş.", title: "Backend Developer", location: "Istanbul" }),
    ).toMatchObject({ duplicate: true, match: "dedupe_key" });
    expect(checkJob(tdb.db, "example", data(), { url: "https://x.com/1", company: "Şu Anki Şirket A.Ş." })).toMatchObject({
      blocked: true,
      code: "CURRENT_EMPLOYER",
    });
  });
});

describe("job CLI", () => {
  it("add reads --raw-text-file, then answers duplicate; check answers JSON; errors exit 2", () => {
    const raw = path.join(tmp.root, "page.txt");
    writeFileSync(raw, "Java, Spring Boot, PostgreSQL. İstanbul ofis.");
    const base = ["job", "add", "example", "--site", "linkedin", "--url", LINKEDIN.url, "--company", LINKEDIN.company, "--title", LINKEDIN.title];
    const added = runJat([...base, "--location", LINKEDIN.location, "--raw-text-file", raw], tmp.profilesDir);
    expect(added.status).toBe(0);
    expect(added.json).toMatchObject({ duplicate: false, blocked: false, application_status: "found" });
    expect(getJob(tdb.db, "example", added.json.job_id as number)?.rawText).toBe("Java, Spring Boot, PostgreSQL. İstanbul ofis.");

    const dup = runJat([...base, "--location", "İstanbul"], tmp.profilesDir);
    expect(dup).toMatchObject({ status: 0, json: { duplicate: true, job_id: added.json.job_id } });

    expect(runJat(["job", "check", "example", "--url", "https://linkedin.com/jobs/view/4001"], tmp.profilesDir)).toMatchObject({
      status: 0,
      json: { duplicate: true, match: "canonical_url" },
    });
    expect(runJat([...base, "--raw-text-file", path.join(tmp.root, "missing.txt")], tmp.profilesDir)).toMatchObject({
      status: 2,
      json: { code: "FILE_NOT_FOUND" },
    });
    expect(runJat(["job", "check", "nope", "--url", "https://x.com"], tmp.profilesDir)).toMatchObject({
      status: 2,
      json: { code: "PROFILE_NOT_FOUND" },
    });
  });
});
