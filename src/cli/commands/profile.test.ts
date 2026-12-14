import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setProfileValue, showProfile } from "@/cli/commands/profile";
import { runJat as jat, runJatAsync as jatAsync, type TempProfiles, useTempProfiles } from "@/io/profile/testing";

/**
 * In-process tests for the command functions plus a few runs through the real CLI entry
 * (tsx src/cli/index.ts) for wiring, JSON output and exit codes. Every run uses a temp copy of
 * profiles/example via JAT_PROFILES_DIR.
 */

let tmp: TempProfiles;
beforeEach(() => {
  tmp = useTempProfiles();
});
afterEach(() => tmp.cleanup());

describe("profile commands (in process)", () => {
  it("show returns profile, answers and blacklist", () => {
    const shown = showProfile("example");
    expect(shown.name).toBe("example");
    expect(shown.profile.salary.TRY).toEqual({ net: 0, gross: 0 });
    expect(shown.answers.notice_period).toBe("1 ay");
    expect(shown.blacklist.keywords).toContain("intern");
  });

  it("set writes a JSON value, a string value and an answers value", async () => {
    expect(await setProfileValue("example", "profile", "salary.TRY.net", "85000")).toMatchObject({ value: 85000, changed: true });
    await setProfileValue("example", "profile", "current_employer", "none");
    await setProfileValue("example", "answers", "notice_period", "2 hafta");
    const shown = showProfile("example");
    expect(shown.profile.salary.TRY.net).toBe(85000);
    expect(shown.profile.current_employer).toBe("none");
    expect(shown.answers.notice_period).toBe("2 hafta");
  });

  it("set falls back to the raw string when the JSON value has the wrong type", async () => {
    expect(await setProfileValue("example", "profile", "phone", "5551234567")).toMatchObject({ value: "5551234567" });
    expect(showProfile("example").profile.phone).toBe("5551234567");
    await expect(setProfileValue("example", "profile", "experience.years", "many")).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
    });
  });
});

describe("jat profile (CLI)", () => {
  it("show prints JSON and never includes .env content", () => {
    const r = jat(["profile", "show", "example"], tmp.profilesDir);
    expect(r.status).toBe(0);
    expect((r.json.profile as { email: string }).email).toBe("adsoyad.jobs@gmail.com");
    expect(r.stdout).not.toContain("JAT_IMAP");
  });

  it("set validates: a wrong type exits 2 and leaves the file alone", () => {
    const file = path.join(tmp.dir(), "profile.yaml");
    const before = readFileSync(file, "utf8");
    const bad = jat(["profile", "set", "example", "--path", "salary.USD.net", "--value", "lots"], tmp.profilesDir);
    expect(bad.status).toBe(2);
    expect(bad.json).toMatchObject({ code: "VALIDATION_FAILED" });
    expect(bad.json.error).toMatch(/salary\.USD\.net: Expected number/);
    expect(readFileSync(file, "utf8")).toBe(before);

    const ok = jat(["profile", "set", "example", "--path", "languages.apply_in", "--value", '["en"]'], tmp.profilesDir);
    expect(ok.status).toBe(0);
    expect(ok.json).toMatchObject({ ok: true, path: "languages.apply_in", value: ["en"], changed: true });
    expect(readFileSync(file, "utf8")).toBe(before.replace('apply_in: ["tr", "en"]', 'apply_in: ["en"]'));
  });

  it("rejects invalid and unknown profile names with exit 2", () => {
    for (const name of ["../x", "Enes", "a/b"]) {
      const r = jat(["profile", "show", name], tmp.profilesDir);
      expect(r.status).toBe(2);
      expect(r.json.code).toBe("INVALID_PROFILE_NAME");
    }
    expect(jat(["profile", "show", "nobody"], tmp.profilesDir).json.code).toBe("PROFILE_NOT_FOUND");
  });

  it("show reports an invalid profile with path-precise issues", () => {
    const file = path.join(tmp.dir(), "profile.yaml");
    const text = readFileSync(file, "utf8").replace("years: 3", 'years: "üç"');
    writeFileSync(file, text);
    const r = jat(["profile", "show", "example"], tmp.profilesDir);
    expect(r.status).toBe(2);
    expect(r.json.code).toBe("PROFILE_INVALID");
    expect(r.json.issues).toEqual([{ file: "profile.yaml", path: "experience.years", message: "Expected number, received string" }]);
  });

  it("keeps both updates when two CLI processes write at once", async () => {
    const [a, b] = await Promise.all([
      jatAsync(["blacklist", "add", "example", "--type", "company", "--value", "Acme"], tmp.profilesDir),
      jatAsync(["blacklist", "add", "example", "--type", "job", "--value", "https://jobs.test/9", "--reason", "red"], tmp.profilesDir),
    ]);
    expect([a.status, b.status]).toEqual([0, 0]);
    const shown = showProfile("example");
    expect(shown.blacklist.companies).toEqual(["Acme"]);
    expect(shown.blacklist.jobs).toEqual([{ url: "https://jobs.test/9", reason: "red" }]);
  });
});
