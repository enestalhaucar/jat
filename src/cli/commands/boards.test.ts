import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addBoard, boardsFor, MAX_PER_COMPANY, removeBoard, scanBoards } from "@/cli/commands/boards";
import { addJob } from "@/cli/commands/job";
import { type CliFixture, cliFixture, NOW, P } from "@/cli/testing";
import { BoardClient, type FetchLike } from "@/io/boards/fetch";
import { insertSiteEvent, listJobs } from "@/io/db/repo";

let fx: CliFixture;
beforeEach(() => void (fx = cliFixture()));
afterEach(() => fx.cleanup());

const ashbyJob = (id: string, over: object = {}) => ({
  id, title: "Backend Engineer", jobUrl: `https://jobs.ashbyhq.com/acme/${id}`, location: "Istanbul, Turkey", isRemote: false,
  publishedAt: "2026-12-01T00:00:00Z", descriptionPlain: "Java services.", ...over,
});

/** Answers by the part of the address each key names; everything else is 404. */
function web(answers: Record<string, unknown>) {
  const calls: string[] = [];
  const fetcher: FetchLike = async (url) => {
    calls.push(url);
    const key = Object.keys(answers).find((k) => url.includes(k));
    const answer = key === undefined ? 404 : answers[key];
    if (answer instanceof Error) throw answer;
    const status = typeof answer === "number" ? answer : 200;
    return { status, ok: status === 200, json: async () => answer };
  };
  return { client: new BoardClient(fetcher), calls };
}

const scan = (answers: Record<string, unknown>, opts: { limit?: number; company?: string } = {}) => {
  const { client, calls } = web(answers);
  return scanBoards(fx.db, P, fx.data(), { client, now: NOW, ...opts }).then((r) => ({ ...r, calls }));
};

const acme = () => addBoard(fx.db, P, { url: "https://jobs.ashbyhq.com/acme", company: "Acme" });

describe("boards add / remove", () => {
  it("adds a company once, for this profile only, and removes it", () => {
    const shared = boardsFor(fx.db, P).length;
    expect(acme()).toEqual({ added: true, site: "ashby", slug: "acme", company: "Acme" });
    expect(addBoard(fx.db, P, { url: "https://jobs.ashbyhq.com/ACME/123", company: "x" })).toMatchObject({ added: false, company: "Acme" });
    expect(boardsFor(fx.db, P)).toHaveLength(shared + 1);
    expect(boardsFor(fx.db, "other")).toHaveLength(shared);
    expect(removeBoard(fx.db, P, "https://jobs.ashbyhq.com/acme").removed).toBe(true);
    expect(removeBoard(fx.db, P, "https://jobs.ashbyhq.com/acme").removed).toBe(false);
  });

  it("knows the shared ones and refuses other addresses", () => {
    expect(addBoard(fx.db, P, { url: "https://jobs.lever.co/trendyol", company: "T" })).toMatchObject({ added: false, company: "Trendyol" });
    expect(() => addBoard(fx.db, P, { url: "https://acme.com/careers", company: "Acme" })).toThrow(expect.objectContaining({ code: "INVALID_URL" }));
    expect(() => addBoard(fx.db, P, { url: "https://jobs.lever.co/acme", company: " " })).toThrow(expect.objectContaining({ code: "INVALID_VALUE" }));
  });
});

describe("boards scan", () => {
  it("answers with the suitable postings and their texts, and records nothing", async () => {
    acme();
    const r = await scan({ "job-board/acme": { jobs: [ashbyJob("1"), ashbyJob("2", { title: "Accountant" }), ashbyJob("3", { location: "Berlin" })] } }, { company: "Acme" });
    expect(r).toMatchObject({ boards: 1, postings: 3, dropped: { role: 1, location: 1 }, more: 0, failed: [], sites_closed: [] });
    expect(r.candidates).toEqual([
      expect.objectContaining({ site: "ashby", company: "Acme", title: "Backend Engineer", place: "onsite", role: "primary", url: "https://jobs.ashbyhq.com/acme/1" }),
    ]);
    expect(readFileSync(r.candidates[0]!.text_file!, "utf8")).toContain("Java services.");
    expect(listJobs(fx.db, P)).toEqual([]);
  });

  it("leaves out known and blacklisted postings", async () => {
    acme();
    addJob(fx.db, P, fx.data(), { site: "ashby", url: "https://jobs.ashbyhq.com/acme/1", company: "Acme", title: "Backend Engineer", location: "Istanbul" });
    const r = await scan(
      { "job-board/acme": { jobs: [ashbyJob("1"), ashbyJob("2", { title: "Backend Developer", descriptionPlain: "komisyonlu" }), ashbyJob("3", { title: "Backend Engineer, Payments" })] } },
      { company: "acme" },
    );
    expect(r.dropped).toMatchObject({ known: 1, blacklisted: 1 });
    expect(r.candidates.map((c) => c.title)).toEqual(["Backend Engineer, Payments"]);
  });

  it("reads greenhouse texts only for the chosen ones; a text it cannot read is null", async () => {
    addBoard(fx.db, P, { url: "https://boards.greenhouse.io/beta", company: "Beta" });
    const job = (id: number, title: string) => ({ id, title, absolute_url: `https://boards.greenhouse.io/beta/jobs/${id}`, location: { name: "Istanbul" } });
    const r = await scan(
      { "beta/jobs/1": { content: "&lt;p&gt;Java&lt;/p&gt;" }, "beta/jobs/2": 500, "boards/beta/jobs": { jobs: [job(1, "Backend Engineer"), job(2, "Backend Developer"), job(3, "Accountant")] } },
      { company: "Beta" },
    );
    expect(r.calls).toHaveLength(3);
    expect(r.candidates.map((c) => c.text_file === null)).toEqual([false, true]);
  });

  it("one company cannot fill the answer; the rest is counted", async () => {
    acme();
    const jobs = Array.from({ length: 9 }, (_, i) => ashbyJob(String(i), { title: `Backend Engineer, Team ${i}` }));
    const all = await scan({ "job-board/acme": { jobs } });
    expect(all.candidates).toHaveLength(MAX_PER_COMPANY);
    expect(all.more).toBe(9 - MAX_PER_COMPANY);
    expect((await scan({ "job-board/acme": { jobs } }, { company: "Acme" })).candidates).toHaveLength(9);
    const two = await scan({ "job-board/acme": { jobs } }, { company: "Acme", limit: 2 });
    expect(two).toMatchObject({ more: 7 });
    // The earlier scan's texts are gone.
    expect(readdirSync(path.dirname(two.candidates[0]!.text_file!))).toHaveLength(2);
  });

  it("a refusal stops that site for the scan; the others go on", async () => {
    acme();
    const r = await scan({ "api.lever.co": 429, "job-board/acme": { jobs: [ashbyJob("1")] } });
    const lever = boardsFor(fx.db, P).filter((b) => b.site === "lever").length;
    expect(r.failed.filter((f) => f.site === "lever")).toHaveLength(lever);
    expect(r.failed.some((f) => f.code === "SITE_STOPPED")).toBe(true);
    expect(r.calls.filter((u) => u.includes("api.lever.co")).length).toBeLessThan(lever);
    expect(r.candidates).toHaveLength(1);
  });

  it("a dropped connection is tried once more, a refusal is not", async () => {
    acme();
    const dropped = await scan({ "job-board/acme": new TypeError("fetch failed") }, { company: "Acme" });
    expect(dropped).toMatchObject({ boards: 0, failed: [{ site: "ashby", board: "acme", code: "NO_CONNECTION" }] });
    expect(dropped.calls).toHaveLength(2);
    expect((await scan({ "job-board/acme": 403 }, { company: "Acme" })).calls).toHaveLength(1);
  });

  it("does not ask a site that is closed today", async () => {
    acme();
    insertSiteEvent(fx.db, { profile: P, site: "ashby", type: "block", now: NOW });
    const r = await scan({ "job-board/acme": { jobs: [ashbyJob("1")] } }, { company: "Acme" });
    expect(r).toMatchObject({ sites_closed: ["ashby"], candidates: [], calls: [] });
  });

  it("follows the owner's switch and names an unknown company", async () => {
    await expect(scan({}, { company: "Nobody Knows" })).rejects.toMatchObject({ code: "BOARD_NOT_FOUND" });
    await fx.setProfile({ path: "sites.company_ats", value: "false" });
    await expect(scan({})).rejects.toMatchObject({ code: "SITE_DISABLED" });
    expect(existsSync(path.join(fx.dataDir, P, "board-scan"))).toBe(false);
  });

  it("CLI: list and a wrong --limit", () => {
    expect(fx.jat("boards", "list", P)).toMatchObject({ status: 0, json: { own: [] } });
    expect(fx.jat("boards", "scan", P, "--limit", "0")).toMatchObject({ status: 2, json: { code: "INVALID_VALUE" } });
  });
});
