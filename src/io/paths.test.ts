import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { dataDir, dbPath, jatRoot, profilesDir } from "@/io/paths";

const KEYS = ["JAT_ROOT", "JAT_DATA_DIR", "JAT_DB", "JAT_PROFILES_DIR"] as const;
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));

afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("paths", () => {
  it("finds the repo root from cwd and derives defaults", () => {
    for (const k of KEYS) delete process.env[k];
    const root = jatRoot();
    expect(path.basename(path.join(root, "package.json"))).toBe("package.json");
    expect(dataDir()).toBe(path.join(root, "data"));
    expect(dbPath()).toBe(path.join(root, "data", "jat.db"));
    expect(profilesDir()).toBe(path.join(root, "profiles"));
  });

  it("honours env overrides in order root → data → db", () => {
    for (const k of KEYS) delete process.env[k];
    process.env.JAT_ROOT = "/tmp/jat-root";
    expect(dataDir()).toBe("/tmp/jat-root/data");
    process.env.JAT_DATA_DIR = "/tmp/jat-data";
    expect(dbPath()).toBe("/tmp/jat-data/jat.db");
    process.env.JAT_DB = "/tmp/other.db";
    expect(dbPath()).toBe("/tmp/other.db");
    process.env.JAT_PROFILES_DIR = "/tmp/p";
    expect(profilesDir()).toBe("/tmp/p");
  });
});
