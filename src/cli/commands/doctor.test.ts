import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runDoctor, versionAtLeast } from "@/cli/commands/doctor";

let tmp: string;

beforeEach(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "jat-doctor-"));
  process.env.JAT_DATA_DIR = path.join(tmp, "data");
});

afterEach(() => {
  delete process.env.JAT_DATA_DIR;
  rmSync(tmp, { recursive: true, force: true });
});

describe("versionAtLeast", () => {
  it.each([
    ["v22.13.0", true],
    ["v22.12.9", false],
    ["v22.14.1", true],
    ["v26.4.0", true],
    ["v20.19.0", false],
  ])("%s >= 22.13.0 is %s", (v, expected) => {
    expect(versionAtLeast(v, "22.13.0")).toBe(expected);
  });
});

describe("runDoctor", () => {
  it("returns {ok, checks[]} with node, tectonic, data_dir and personal_data", () => {
    const report = runDoctor();
    expect(typeof report.ok).toBe("boolean");
    expect(report.checks.map((c) => c.name)).toEqual(["node", "tectonic", "data_dir", "personal_data"]);
    for (const c of report.checks) {
      expect(typeof c.ok).toBe("boolean");
      expect(typeof c.detail).toBe("string");
    }
    expect(report.ok).toBe(report.checks.every((c) => c.ok));
    expect(report.checks.find((c) => c.name === "node")!.ok).toBe(true);
    expect(report.checks.find((c) => c.name === "data_dir")).toMatchObject({ ok: true, detail: process.env.JAT_DATA_DIR });
  });
});

const TSX = path.resolve("node_modules/.bin/tsx");
const CLI = path.resolve("src/cli/index.ts");

function jat(args: string[]) {
  const r = spawnSync(TSX, [CLI, ...args], { encoding: "utf8", env: { ...process.env }, timeout: 60_000 });
  return { status: r.status, stdout: r.stdout, json: JSON.parse(r.stdout.trim().split("\n").at(-1) ?? "null") as Record<string, unknown> };
}

describe("jat CLI", () => {
  it("discovers doctor and prints its JSON on stdout", () => {
    const r = jat(["doctor"]);
    expect(r.json).toHaveProperty("ok");
    expect(Array.isArray(r.json.checks)).toBe(true);
    expect(r.status).toBe(r.json.ok ? 0 : 2);
  });

  it("answers an unknown command with {error, code} and exit 2", () => {
    const r = jat(["no-such-command"]);
    expect(r.status).toBe(2);
    expect(r.json).toMatchObject({ code: "USAGE" });
    expect(typeof r.json.error).toBe("string");
  });
});
