import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadProfile, loadProfileOrThrow } from "@/io/profile/load";
import { type TempProfiles, useTempProfiles } from "@/io/profile/testing";

let tmp: TempProfiles;
beforeEach(() => {
  tmp = useTempProfiles();
});
afterEach(() => tmp.cleanup());

const file = (name: string) => path.join(tmp.dir(), name);

describe("loadProfile", () => {
  it("loads the example's three files", () => {
    const r = loadProfile("example");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.profile.name).toBe("Ad Soyad");
    expect(r.data.answers.notice_period).toBe("1 ay");
    expect(r.data.blacklist.keywords).toContain("staj");
  });

  it("returns path-precise issues per file", () => {
    writeFileSync(file("profile.yaml"), readFileSync(file("profile.yaml"), "utf8").replace("USD: { net: 0", 'USD: { net: "x"'));
    writeFileSync(file("answers.yaml"), readFileSync(file("answers.yaml"), "utf8").replace("willing_to_relocate: false", "willing_to_relocate: maybe"));
    const r = loadProfile("example");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues).toEqual([
      { file: "profile.yaml", path: "salary.USD.net", message: "Expected number, received string" },
      { file: "answers.yaml", path: "willing_to_relocate", message: "Expected boolean, received string" },
    ]);
    expect(() => loadProfileOrThrow("example")).toThrow(/profile.yaml: salary.USD.net: Expected number/);
  });

  it("reports a missing file and a YAML syntax error", () => {
    rmSync(file("blacklist.yaml"));
    writeFileSync(file("answers.yaml"), "notice_period: [unclosed\n");
    const r = loadProfile("example");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues).toContainEqual({ file: "blacklist.yaml", path: "", message: "file not found" });
    expect(r.issues.find((i) => i.file === "answers.yaml")?.message).toMatch(/line/i);
  });

  it("rejects duplicate keys", () => {
    writeFileSync(file("blacklist.yaml"), "companies: []\ncompanies: [x]\n");
    const r = loadProfile("example");
    expect(r.ok).toBe(false);
  });

  it("throws for bad names and missing profiles", () => {
    expect(() => loadProfile("../example")).toThrow(expect.objectContaining({ code: "INVALID_PROFILE_NAME" }) as unknown as Error);
    expect(() => loadProfile("nobody")).toThrow(expect.objectContaining({ code: "PROFILE_NOT_FOUND" }) as unknown as Error);
  });
});
