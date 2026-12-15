import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkNode, checkTectonic, profilesNeedingTectonic, runDoctor, tectonicFor, versionAtLeast, warmDocuments } from "@/cli/commands/doctor";
import { makePdf } from "@/io/cv/testing";
import { useTempProfiles } from "@/io/profile/testing";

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

describe("a fresh computer", () => {
  it("a missing tool says what to install; a present one says nothing", () => {
    expect(checkTectonic(path.join(tmp, "no-tectonic"))).toMatchObject({ ok: false, fix: expect.stringContaining("tectonic") });
    expect(checkNode("v20.1.0")).toMatchObject({ ok: false, fix: expect.stringContaining("22.13") });
    expect(checkNode("v26.4.0")).toEqual({ name: "node", ok: true, detail: "v26.4.0" });
  });

  it("--warm also compiles the CV template, so its packages are there before the first upload", () => {
    expect(warmDocuments(path.resolve("."))).toEqual([expect.stringContaining("JAT warm-up"), expect.stringContaining("\\usepackage{marvosym}")]);
    expect(warmDocuments(tmp)).toHaveLength(1);
  });
});

describe("tectonic is optional unless a CV is LaTeX", () => {
  const missing = () => checkTectonic(path.join(tmp, "no-tectonic"));

  it("a PDF CV that is sent as it is, or no profile at all, does not need it", () => {
    expect(tectonicFor([], missing())).toMatchObject({ ok: true, optional: true, fix: expect.stringContaining("tectonic") });
    expect(tectonicFor(["ayse"], missing())).toMatchObject({ ok: false, detail: expect.stringContaining("ayse") });
    expect(tectonicFor([], { name: "tectonic", ok: true, detail: "Tectonic 0.17.0" })).toEqual({ name: "tectonic", ok: true, detail: "Tectonic 0.17.0" });
  });

  it("looks at every profile of the owner's, not at the template", () => {
    const tp = useTempProfiles(["example"]);
    try {
      expect(profilesNeedingTectonic()).toEqual([]);
    } finally {
      tp.cleanup();
    }
    const own = useTempProfiles(["example", "pdf", "tailor", "tex"]);
    try {
      for (const name of ["pdf", "tailor"]) writeFileSync(path.join(own.dir(name), "cv", "source.pdf"), makePdf([["x"]]));
      const yaml = path.join(own.dir("tailor"), "profile.yaml");
      writeFileSync(yaml, readFileSync(yaml, "utf8").replace("mode: as_is", "mode: tailored"));
      expect(profilesNeedingTectonic()).toEqual(["tailor", "tex"]);
    } finally {
      own.cleanup();
    }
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
