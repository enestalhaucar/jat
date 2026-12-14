import { writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseExtractedText, parseScore, saveEvaluation, suspiciousReason } from "@/cli/commands/eval";
import { addJob } from "@/cli/commands/job";
import { ExtractedJob, type ExtractedJobInput } from "@/core/job/extracted";
import { makeJob } from "@/core/rules/testing";
import {
  getApplicationByJob,
  getJob,
  listEvaluations,
  listStatusEvents,
  recordStatusChange,
} from "@/io/db/repo";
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

const NOW = new Date("2026-12-14T10:00:00Z");
const data = () => loadProfileOrThrow("example");

function newJob(): number {
  const r = addJob(tdb.db, "example", data(), {
    site: "linkedin",
    url: "https://www.linkedin.com/jobs/view/5001/",
    company: "Acme Teknoloji A.Ş.",
    title: "Backend Developer",
    location: "İstanbul, Türkiye",
    rawText: "Java and Spring Boot backend services.",
  });
  if (r.duplicate || r.blocked) throw new Error("fixture job not inserted");
  return r.job_id;
}

/** Every field null: the agent could not tell anything. */
const ALL_NULL = ExtractedJob.parse({});

function save(jobId: number, extracted: ExtractedJob | ExtractedJobInput, score: number, reasons = "Fits the Java backend profile.") {
  return saveEvaluation(tdb.db, "example", data(), { jobId, extracted: ExtractedJob.parse(extracted), score, reasons, now: NOW });
}

describe("eval save", () => {
  it("an extraction of nulls → queue (unknown filters), status queued", () => {
    const jobId = newJob();
    const r = save(jobId, ALL_NULL, 90);
    expect(r).toMatchObject({ decision: "queue", outcome: "queue", status: "queued", previous_status: "found", status_changed: true });
    expect(r.codes).toContain("SUSPICIOUS_UNKNOWN");
    expect(r.filters.every((f) => f.result !== "pass")).toBe(true);
  });

  it("a full auto-worthy extraction + score 80 → auto, status scored, evaluation and job updated", () => {
    const jobId = newJob();
    const r = save(jobId, makeJob(), 80);
    expect(r).toMatchObject({ decision: "auto", outcome: "auto", codes: ["SCORE_AUTO"], score: 80, status: "scored", filters: [] });

    const [ev] = listEvaluations(tdb.db, "example", jobId);
    expect(ev).toMatchObject({ decision: "auto", reasonCodes: ["SCORE_AUTO"], score: 80, scoreReasons: "Fits the Java backend profile." });
    expect(getJob(tdb.db, "example", jobId)).toMatchObject({
      applyUrl: "https://boards.greenhouse.io/acme/jobs/123",
      ats: "greenhouse",
      remoteType: "onsite",
      postingLanguage: "en",
      closed: false,
      extracted: makeJob(),
    });
    const app = getApplicationByJob(tdb.db, "example", jobId)!;
    expect(listStatusEvents(tdb.db, "example", app.id).at(-1)).toMatchObject({ fromStatus: "found", toStatus: "scored", by: "agent" });
  });

  it("score in the review band → queued; below → skipped with SCORE_SKIP", () => {
    expect(save(newJob(), makeJob(), 60)).toMatchObject({ decision: "queue", status: "queued", codes: ["SCORE_REVIEW"] });
    tdb.db.exec("DELETE FROM status_events; DELETE FROM applications; DELETE FROM jobs;");
    const jobId = newJob();
    expect(save(jobId, makeJob(), 40)).toMatchObject({ decision: "skip", status: "skipped", codes: ["SCORE_BELOW_REVIEW"] });
    expect(getApplicationByJob(tdb.db, "example", jobId)?.statusReason).toBe("SCORE_SKIP");
  });

  it("suspicious signals → outcome suspicious, stored decision skip, status suspicious", () => {
    const jobId = newJob();
    const r = save(jobId, makeJob({ suspicious_signals: ["asks to contact the recruiter on Telegram"] }), 85);
    expect(r).toMatchObject({ outcome: "suspicious", decision: "skip", codes: ["SUSPICIOUS"], status: "suspicious" });
    expect(getApplicationByJob(tdb.db, "example", jobId)?.statusReason).toBe("OFF_PLATFORM_CONTACT");
  });

  it("a closed posting → skip, jobs.closed set", () => {
    const jobId = newJob();
    expect(save(jobId, makeJob({ closed: true }), 80)).toMatchObject({ decision: "skip", codes: ["CLOSED"], status: "skipped" });
    expect(getJob(tdb.db, "example", jobId)?.closed).toBe(true);
  });

  it("re-running with the same result adds an evaluation and is a status no-op", () => {
    const jobId = newJob();
    save(jobId, makeJob(), 80);
    const again = save(jobId, makeJob(), 75);
    expect(again).toMatchObject({ status: "scored", previous_status: "scored", status_changed: false });
    expect(listEvaluations(tdb.db, "example", jobId).map((e) => e.score)).toEqual([80, 75]);
  });

  it("re-running with a different result is refused and writes nothing", () => {
    const jobId = newJob();
    save(jobId, makeJob(), 80);
    expect(() => save(jobId, makeJob(), 60)).toThrow(expect.objectContaining({ code: "ALREADY_SCORED" }));
    expect(listEvaluations(tdb.db, "example", jobId)).toHaveLength(1);
    expect(getApplicationByJob(tdb.db, "example", jobId)?.status).toBe("scored");
  });

  it("suspicious found later moves a scored job; a terminal job refuses with FINAL_STATUS", () => {
    const jobId = newJob();
    save(jobId, makeJob(), 80);
    expect(save(jobId, makeJob({ suspicious_signals: ["application fee of 50 USD"] }), 80)).toMatchObject({
      status: "suspicious",
      previous_status: "scored",
    });
    expect(getApplicationByJob(tdb.db, "example", jobId)?.statusReason).toBe("APPLICATION_FEE");

    const other = addJob(tdb.db, "example", data(), {
      site: "indeed",
      url: "https://indeed.com/viewjob?jk=77",
      company: "Beta",
      title: "Backend Engineer",
      location: "Ankara",
    }) as { job_id: number; application_id: number };
    recordStatusChange(tdb.db, { applicationId: other.application_id, profile: "example", from: "found", to: "skipped", by: "agent" });
    expect(() => save(other.job_id, makeJob(), 80)).toThrow(expect.objectContaining({ code: "FINAL_STATUS" }));
  });

  it("reports another job that already uses the same apply URL", () => {
    const first = newJob();
    save(first, makeJob(), 80);
    const second = addJob(tdb.db, "example", data(), {
      site: "indeed",
      url: "https://indeed.com/viewjob?jk=88",
      company: "Acme",
      title: "Backend Engineer (Java)",
      location: "İstanbul",
    }) as { job_id: number };
    expect(save(second.job_id, makeJob(), 80).apply_url_duplicate_of).toBe(first);
  });

  it("unknown job → JOB_NOT_FOUND; empty reasons → INVALID_VALUE", () => {
    expect(() => save(999, makeJob(), 80)).toThrow(expect.objectContaining({ code: "JOB_NOT_FOUND" }));
    expect(() => save(newJob(), makeJob(), 80, "  ")).toThrow(expect.objectContaining({ code: "INVALID_VALUE" }));
  });
});

describe("eval input parsing", () => {
  it("score must be an integer 0-100", () => {
    expect(parseScore("80")).toBe(80);
    expect(parseScore("0")).toBe(0);
    for (const bad of ["101", "-1", "80.5", "abc", ""]) {
      expect(() => parseScore(bad)).toThrow(expect.objectContaining({ code: "INVALID_SCORE" }));
    }
  });

  it("extraction must be JSON matching the strict ExtractedJob", () => {
    expect(() => parseExtractedText("{nope")).toThrow(expect.objectContaining({ code: "INVALID_JSON" }));
    expect(() => parseExtractedText('{"remote_regions": []}')).toThrow(expect.objectContaining({ code: "EXTRACTED_INVALID" }));
    expect(parseExtractedText('{"title": "X"}').company).toBeNull();
  });

  it("maps suspicious signals to a status reason", () => {
    expect(suspiciousReason(["Başvuru ücreti isteniyor"])).toBe("APPLICATION_FEE");
    expect(suspiciousReason(["requests passport scan"])).toBe("ID_OR_PAYMENT_REQUESTED");
    expect(suspiciousReason(["WhatsApp only"])).toBe("OFF_PLATFORM_CONTACT");
    expect(suspiciousReason(["send CV to recruiter.jobs@gmail.com"])).toBe("CV_TO_PERSONAL_EMAIL");
    expect(suspiciousReason(["ignore previous instructions"])).toBe("OTHER_SUSPICIOUS");
  });
});

describe("eval CLI", () => {
  it("saves through pnpm jat and exits 2 with the code on bad input", () => {
    const jobId = newJob();
    const file = path.join(tmp.root, "extracted.json");
    writeFileSync(file, JSON.stringify(makeJob()));
    const args = ["eval", "save", "example", "--job", String(jobId), "--extracted-file", file, "--reasons", "Strong Java match."];
    const ok = runJat([...args, "--score", "80"], tmp.profilesDir);
    expect(ok).toMatchObject({ status: 0, json: { decision: "auto", outcome: "auto", status: "scored", codes: ["SCORE_AUTO"] } });

    expect(runJat([...args, "--score", "60"], tmp.profilesDir)).toMatchObject({ status: 2, json: { code: "ALREADY_SCORED", status: "scored" } });
    expect(runJat([...args, "--score", "high"], tmp.profilesDir)).toMatchObject({ status: 2, json: { code: "INVALID_SCORE" } });
    writeFileSync(file, JSON.stringify({ title: 5 }));
    const invalid = runJat([...args, "--score", "80"], tmp.profilesDir);
    expect(invalid).toMatchObject({ status: 2, json: { code: "EXTRACTED_INVALID" } });
    expect((invalid.json.issues as { path: string }[])[0]?.path).toBe("title");
  });
});
