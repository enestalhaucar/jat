import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addJob, addToStringList, setAtPath, upsertCustomAnswer } from "@/io/profile/edit";
import { loadProfileOrThrow } from "@/io/profile/load";
import { updateProfileFile } from "@/io/profile/save";
import { type TempProfiles, useTempProfiles } from "@/io/profile/testing";

let tmp: TempProfiles;
beforeEach(() => {
  tmp = useTempProfiles();
});
afterEach(() => tmp.cleanup());

const read = (file: string) => readFileSync(path.join(tmp.dir(), file), "utf8");
const comments = (text: string) => text.split("\n").filter((l) => l.includes("#")).map((l) => l.slice(l.indexOf("#")).trim());
const topKeys = (text: string) => text.split("\n").filter((l) => /^[a-z_]+:/.test(l)).map((l) => l.split(":")[0]);

describe("updateProfileFile keeps the file as written", () => {
  it("changes only the edited scalar, byte for byte", async () => {
    const before = read("profile.yaml");
    const r = await updateProfileFile("example", "profile", (doc) => setAtPath(doc, ["salary", "USD", "net"], 50000));
    expect(r.changed).toBe(true);
    expect(r.data.salary.USD.net).toBe(50000);
    expect(read("profile.yaml")).toBe(before.replace("USD: { net: 0, gross: 0 } # yıllık", "USD: { net: 50000, gross: 0 } # yıllık"));
  });

  it("keeps quote style, inline comments and alignment when a string changes", async () => {
    const before = read("profile.yaml");
    await updateProfileFile("example", "profile", (doc) => setAtPath(doc, ["email"], "enes.jobs@gmail.com"));
    expect(read("profile.yaml")).toBe(before.replace('"adsoyad.jobs@gmail.com"   #', '"enes.jobs@gmail.com"   #'));
  });

  it("replaces a flow list in place", async () => {
    const before = read("profile.yaml");
    await updateProfileFile("example", "profile", (doc) => setAtPath(doc, ["languages", "apply_in"], ["en"]));
    expect(read("profile.yaml")).toBe(before.replace('apply_in: ["tr", "en"]    #', 'apply_in: ["en"]    #'));
  });

  it("appends to a flow list in place", async () => {
    const before = read("blacklist.yaml");
    await updateProfileFile("example", "blacklist", (doc) => addToStringList(doc, "companies", "Acme A.Ş."));
    expect(read("blacklist.yaml")).toBe(before.replace("companies: []", 'companies: ["Acme A.Ş."]'));
  });

  it("keeps every comment and the key order when a block list is created", async () => {
    const before = read("blacklist.yaml");
    await updateProfileFile("example", "blacklist", (doc) => addJob(doc, "https://jobs.test/1", "red"));
    const after = read("blacklist.yaml");
    expect(comments(after)).toEqual(comments(before));
    expect(topKeys(after)).toEqual(topKeys(before));
    // only the jobs entry is re-rendered; the lines around it are untouched
    const jobsBlock = 'jobs:\n  - url: "https://jobs.test/1"\n    reason: "red"\n  # - url: "..."  reason: "red"\n';
    expect(after).toBe(before.replace('jobs: []        # - url: "..."  reason: "red"\n', jobsBlock));
    expect(loadProfileOrThrow("example").blacklist.jobs).toEqual([{ url: "https://jobs.test/1", reason: "red" }]);

    await updateProfileFile("example", "blacklist", (doc) => addJob(doc, "https://jobs.test/2", "manual"));
    const jobsBlock2 = jobsBlock.replace("  # -", '  - url: "https://jobs.test/2"\n    reason: "manual"\n  # -');
    expect(read("blacklist.yaml")).toBe(before.replace('jobs: []        # - url: "..."  reason: "red"\n', jobsBlock2));
  });

  it("keeps answers.yaml comments when the first custom answer is added", async () => {
    const before = read("answers.yaml");
    await updateProfileFile("example", "answers", (doc) => upsertCustomAnswer(doc, "Do you have a passport?", "Yes"));
    const after = read("answers.yaml");
    expect(comments(after)).toEqual(comments(before));
    expect(topKeys(after)).toEqual(topKeys(before));
    expect(after.slice(0, after.indexOf("custom:"))).toBe(before.slice(0, before.indexOf("custom:")));
    expect(loadProfileOrThrow("example").answers.custom).toEqual([{ question: "Do you have a passport?", answer: "Yes" }]);

    // replacing the answer later is an in-place scalar edit
    const mid = read("answers.yaml");
    await updateProfileFile("example", "answers", (doc) => upsertCustomAnswer(doc, "do you have a passport", "No"));
    expect(read("answers.yaml")).toBe(mid.replace('answer: "Yes"', 'answer: "No"'));
  });
});

describe("updateProfileFile validation", () => {
  it("does not write an invalid value", async () => {
    const before = read("profile.yaml");
    await expect(
      updateProfileFile("example", "profile", (doc) => setAtPath(doc, ["salary", "USD", "net"], "lots")),
    ).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
      details: { issues: [{ file: "profile.yaml", path: "salary.USD.net", message: "Expected number, received string" }] },
    });
    expect(read("profile.yaml")).toBe(before);
  });

  it("rejects an unknown key (typo in path) without writing", async () => {
    const before = read("profile.yaml");
    await expect(
      updateProfileFile("example", "profile", (doc) => setAtPath(doc, ["salary", "USD", "nett"], 1)),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(read("profile.yaml")).toBe(before);
  });

  it("does not rewrite the file when nothing changes", async () => {
    await updateProfileFile("example", "blacklist", (doc) => addToStringList(doc, "keywords", "STAJ"));
    const st = statSync(path.join(tmp.dir(), "blacklist.yaml"));
    const r = await updateProfileFile("example", "blacklist", (doc) => addToStringList(doc, "keywords", "staj"));
    expect(r).toMatchObject({ changed: false, result: "exists" });
    expect(statSync(path.join(tmp.dir(), "blacklist.yaml")).mtimeMs).toBe(st.mtimeMs);
  });

  it("refuses to write when the file on disk is not valid YAML", async () => {
    const { writeFileSync } = await import("node:fs");
    writeFileSync(path.join(tmp.dir(), "blacklist.yaml"), "companies: [oops\n");
    await expect(
      updateProfileFile("example", "blacklist", (doc) => addToStringList(doc, "companies", "x")),
    ).rejects.toMatchObject({ code: "YAML_PARSE_ERROR" });
  });
});

describe("updateProfileFile concurrency", () => {
  it("keeps every update when many run at once", async () => {
    const companies = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"];
    const jobs = ["https://jobs.test/a", "https://jobs.test/b", "https://jobs.test/c"];
    await Promise.all([
      ...companies.map((c) => updateProfileFile("example", "blacklist", (doc) => addToStringList(doc, "companies", c))),
      ...jobs.map((u) => updateProfileFile("example", "blacklist", (doc) => addJob(doc, u, "red"))),
      updateProfileFile("example", "blacklist", (doc) => addToStringList(doc, "keywords", "unpaid")),
    ]);
    const bl = loadProfileOrThrow("example").blacklist;
    expect([...bl.companies].sort()).toEqual([...companies].sort());
    expect(bl.jobs.map((j) => j.url).sort()).toEqual(jobs);
    expect(bl.keywords).toContain("unpaid");
    expect(readdirSync(tmp.dir()).filter((f) => f.startsWith(".lock") || f.endsWith(".tmp"))).toEqual([]);
  });
});
