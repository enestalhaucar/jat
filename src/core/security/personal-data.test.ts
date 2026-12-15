import { describe, expect, it } from "vitest";
import { findPersonalData, isPersonalDataPath } from "@/core/security/personal-data";

describe("isPersonalDataPath", () => {
  it.each([
    ["profiles/example/profile.yaml", false],
    ["profiles/example/answers.yaml", false],
    ["profiles/example/cv/main.tex", false],
    ["profiles/example/.env.example", false],
    ["docs/RULES.md", false],
    ["src/io/db/migrations/001_init.sql", false],
    ["src/io/db/client.ts", false],
    ["README.md", false],
    ["profiles/enes/profile.yaml", true],
    ["profiles/enes/cv/main.tex", true],
    ["profiles/enes/.env", true],
    ["profiles/enes/.env.example", true],
    ["profiles/example/.env", true],
    ["profiles/example/sub/.env", true],
    ["profiles/examples/profile.yaml", true],
    ["data/jat.db", true],
    ["data/enes/applications/x/cv.pdf", true],
    ["jat.db", true],
    ["tmp/x.db-wal", true],
    ["tmp/x.db-shm", true],
    ["profiles\\enes\\profile.yaml", true],
    ["./data/jat.db", true],
  ])("%s -> denied=%s", (p, denied) => {
    expect(isPersonalDataPath(p)).toBe(denied);
  });
});

describe("findPersonalData", () => {
  it("returns only the offending paths", () => {
    expect(findPersonalData(["README.md", "profiles/enes/profile.yaml", "data/jat.db", ""])).toEqual([
      "profiles/enes/profile.yaml",
      "data/jat.db",
    ]);
  });
});
