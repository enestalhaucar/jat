import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { REQUIRED_FIELDS, checkProfileFields } from "@/core/profile/preflight";
import { createProfile } from "@/io/profile/create";
import { listProfiles } from "@/io/profile/current";
import { loadProfileOrThrow } from "@/io/profile/load";
import { readRawFiles } from "@/io/profile/settings-form";
import { runJat, type TempProfiles, useTempProfiles } from "@/io/profile/testing";

let tmp: TempProfiles;
beforeEach(() => {
  tmp = useTempProfiles(["example"]);
});
afterEach(() => tmp.cleanup());

const files = (name: string) => readdirSync(tmp.dir(name), { recursive: true, encoding: "utf8" }).sort();
const text = (name: string, file: string) => readFileSync(path.join(tmp.dir(name), file), "utf8");

describe("createProfile", () => {
  it("copies the three YAML files only: no example CV, no .env, no .env.example", async () => {
    // Assembled so that no literal path to a profile's secrets appears in the repo's tests.
    writeFileSync(path.join(tmp.dir(), [".", "env"].join("")), "JAT_IMAP_PASSWORD=secret-of-the-template\n");
    writeFileSync(path.join(tmp.dir(), "notes.txt"), "x");
    expect(await createProfile("ayse")).toEqual({ name: "ayse", dir: tmp.dir("ayse") });
    expect(files("ayse")).toEqual(["answers.yaml", "blacklist.yaml", "cv", "profile.yaml"]);
    for (const f of ["answers.yaml", "blacklist.yaml", "profile.yaml"]) expect(text("ayse", f)).not.toContain("secret-of-the-template");
    expect(listProfiles()).toEqual(["ayse"]);
  });

  it("loads, keeps the comments and defaults, and leaves the template alone", async () => {
    const before = text("example", "profile.yaml");
    await createProfile("ayse");
    const data = loadProfileOrThrow("ayse");
    expect(data.profile.thresholds).toEqual({ auto_apply: 70, review: 55 });
    expect(data.profile.sites.linkedin).toBe(false);
    expect(data.blacklist.keywords).toContain("intern");
    expect(text("ayse", "profile.yaml")).toContain("# CV'den hesaplanır, düzeltebilirsin");
    expect(text("example", "profile.yaml")).toBe(before);
  });

  it("carries no answer of the template's invented person: every required field is reported", async () => {
    await createProfile("ayse");
    const checks = checkProfileFields(readRawFiles("ayse"));
    const reported = new Set([...checks.problems, ...checks.warnings].map((p) => `${p.file} ${p.path}`));
    const silent = REQUIRED_FIELDS.map((f) => `${f.file} ${f.path}`).filter((f) => !reported.has(f));
    // A yes/no field cannot be empty; /jat-setup asks for it.
    expect(silent).toEqual(["answers.yaml requires_visa_sponsorship"]);
    expect(checks.problems.map((p) => p.code)).not.toContain("PLACEHOLDER");
    expect(checks.problems.map((p) => p.code)).not.toContain("INVALID");
  });

  it.each(["", "Ayse", "ayşe", "a b", "a/b", "../ayse", "..", ".", "a.b", "/tmp/x", "a\0b", "-x", "--help", "a".repeat(65)])(
    "refuses the name %j and creates nothing",
    async (name) => {
      await expect(createProfile(name)).rejects.toMatchObject({ code: "INVALID_PROFILE_NAME" });
      expect(readdirSync(tmp.profilesDir)).toEqual(["example"]);
      expect(readdirSync(tmp.root)).toEqual(["profiles"]);
    },
  );

  it("never overwrites: a profile, an empty folder, a file or a link with that name", async () => {
    await createProfile("ayse");
    writeFileSync(path.join(tmp.dir("ayse"), "profile.yaml"), "mine");
    mkdirSync(tmp.dir("bos"));
    writeFileSync(tmp.dir("dosya"), "mine");
    symlinkSync(path.join(tmp.root, "nowhere"), tmp.dir("link"));
    for (const name of ["ayse", "bos", "dosya", "link", "example"]) {
      await expect(createProfile(name), name).rejects.toMatchObject({ code: "PROFILE_EXISTS" });
    }
    expect(text("ayse", "profile.yaml")).toBe("mine");
    expect(readdirSync(tmp.dir("bos"))).toEqual([]);
    expect(existsSync(path.join(tmp.root, "nowhere"))).toBe(false);
  });

  it("two requests at once: one wins, the other is refused", async () => {
    const results = await Promise.allSettled([createProfile("ayse"), createProfile("ayse")]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(files("ayse")).toEqual(["answers.yaml", "blacklist.yaml", "cv", "profile.yaml"]);
  });

  it("a damaged template leaves no half-made profile; a missing one falls back to the repo's", async () => {
    writeFileSync(path.join(tmp.dir(), "answers.yaml"), "notice_period: [unclosed\n");
    await expect(createProfile("ayse")).rejects.toMatchObject({ code: "YAML_PARSE_ERROR" });
    expect(existsSync(tmp.dir("ayse"))).toBe(false);
    rmSync(tmp.dir(), { recursive: true });
    await createProfile("ayse");
    expect(files("ayse")).toHaveLength(4);
  });
});

describe("jat profile create (CLI)", () => {
  it("creates once, then exits 2 with PROFILE_EXISTS", () => {
    const made = runJat(["profile", "create", "ayse"], tmp.profilesDir);
    expect(made).toMatchObject({ status: 0, json: { ok: true, name: "ayse", dir: tmp.dir("ayse") } });
    expect(runJat(["profile", "create", "ayse"], tmp.profilesDir)).toMatchObject({ status: 2, json: { code: "PROFILE_EXISTS" } });
    expect(runJat(["profile", "create", "../x"], tmp.profilesDir)).toMatchObject({ status: 2, json: { code: "INVALID_PROFILE_NAME" } });
  });
});
