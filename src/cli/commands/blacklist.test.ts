import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { blacklistAdd, blacklistRemove } from "@/cli/commands/blacklist";
import { loadProfileOrThrow } from "@/io/profile/load";
import { runJat, type TempProfiles, useTempProfiles } from "@/io/profile/testing";

let tmp: TempProfiles;
beforeEach(() => {
  tmp = useTempProfiles();
});
afterEach(() => tmp.cleanup());

const blacklist = () => loadProfileOrThrow("example").blacklist;

describe("blacklist add / remove", () => {
  it("adds companies and keywords idempotently", async () => {
    expect(await blacklistAdd("example", "company", "Acme A.Ş.")).toMatchObject({ status: "added", changed: true });
    expect(await blacklistAdd("example", "company", "  acme a.ş. ")).toMatchObject({ status: "exists", changed: false });
    expect(await blacklistAdd("example", "keyword", "Staj")).toMatchObject({ status: "exists", changed: false });
    expect(blacklist().companies).toEqual(["Acme A.Ş."]);
  });

  it("stores jobs as {url, reason} with a default reason", async () => {
    await blacklistAdd("example", "job", "https://jobs.test/1", "red");
    expect(await blacklistAdd("example", "job", "https://jobs.test/2")).toMatchObject({ reason: "manual", status: "added" });
    expect(await blacklistAdd("example", "job", "https://jobs.test/1", "other")).toMatchObject({ status: "exists" });
    expect(blacklist().jobs).toEqual([
      { url: "https://jobs.test/1", reason: "red" },
      { url: "https://jobs.test/2", reason: "manual" },
    ]);
  });

  it("removes entries; removing a missing one is a no-op", async () => {
    expect(await blacklistRemove("example", "keyword", "INTERN")).toMatchObject({ status: "removed", changed: true });
    expect(await blacklistRemove("example", "keyword", "intern")).toMatchObject({ status: "absent", changed: false });
    await blacklistAdd("example", "job", "https://jobs.test/1");
    expect(await blacklistRemove("example", "job", "https://jobs.test/1")).toMatchObject({ status: "removed" });
    expect(blacklist().keywords).not.toContain("intern");
    expect(blacklist().jobs).toEqual([]);
  });

  it("requires an http(s) URL for jobs and a non-empty value", async () => {
    await expect(blacklistAdd("example", "job", "javascript:alert(1)")).rejects.toMatchObject({ code: "INVALID_VALUE" });
    await expect(blacklistAdd("example", "company", "   ")).rejects.toMatchObject({ code: "INVALID_VALUE" });
  });

  it("works through the CLI and keeps the rest of the file", () => {
    const file = path.join(tmp.dir(), "blacklist.yaml");
    const before = readFileSync(file, "utf8");
    const r = runJat(["blacklist", "add", "example", "--type", "keyword", "--value", "unpaid"], tmp.profilesDir);
    expect(r.status).toBe(0);
    expect(r.json).toMatchObject({ ok: true, type: "keyword", value: "unpaid", status: "added" });
    expect(readFileSync(file, "utf8")).toBe(before.replace('"ücretli eğitim"]', '"ücretli eğitim", "unpaid"]'));

    expect(runJat(["blacklist", "add", "example", "--type", "city", "--value", "x"], tmp.profilesDir)).toMatchObject({
      status: 2,
      json: { code: "USAGE" },
    });
    expect(runJat(["blacklist", "remove", "../etc", "--type", "company", "--value", "x"], tmp.profilesDir)).toMatchObject({
      status: 2,
      json: { code: "INVALID_PROFILE_NAME" },
    });
  });
});
