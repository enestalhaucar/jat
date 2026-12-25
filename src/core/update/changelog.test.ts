import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compareVersions, isVersion, newerThan, parseChangelog } from "@/core/update/changelog";

it("compares versions by number", () => {
  expect(compareVersions("0.10.0", "0.9.9")).toBeGreaterThan(0);
  expect(compareVersions("1.0.0", "1.0.0")).toBe(0);
  expect(compareVersions("0.2.0", "1.0.0")).toBeLessThan(0);
  expect([isVersion("1.2.3"), isVersion("1.2"), isVersion("1.2.3-beta"), isVersion(3)]).toEqual([true, false, false, false]);
});

it("reads the releases newer than the installed one", () => {
  const releases = parseChangelog("# X\n- not a release\n\n## 0.3.0 (2027-01-02)\n\n- a\r\n- b\n\n## Notlar\n\n## 0.2.0\n- c\n## 0.1.0 (2026-01-01)\n- d\n");
  expect(newerThan(releases, "0.1.0")).toEqual([
    { version: "0.3.0", date: "2027-01-02", notes: ["a", "b"] },
    { version: "0.2.0", date: null, notes: ["c"] },
  ]);
  expect(newerThan(releases, "0.3.0")).toEqual([]);
});

// Users only hear about a version when both files name it (CLAUDE.md, "Sürüm çıkarma").
it("CHANGELOG.md starts with the version in package.json and says what is new", () => {
  const { version } = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
  const [latest] = parseChangelog(readFileSync("CHANGELOG.md", "utf8"));
  expect(latest?.version).toBe(version);
  expect(latest!.notes.length).toBeGreaterThan(0);
});
