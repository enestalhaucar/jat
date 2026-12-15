import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { salaryFor } from "@/cli/commands/salary";
import { MAX_WAIT_SECONDS, parseSeconds, waitSeconds } from "@/cli/commands/wait";
import { runJat, type TempProfiles, useTempProfiles } from "@/io/profile/testing";

const SLOW = 60_000;
let tmp: TempProfiles;
beforeEach(() => {
  tmp = useTempProfiles();
});
afterEach(() => tmp.cleanup());

describe("wait", () => {
  it("waits at most 540 s per call and reports what is left", async () => {
    const pause = vi.fn(async () => {});
    expect(await waitSeconds(150, pause)).toEqual({ waited_seconds: 150 });
    expect(await waitSeconds(700, pause)).toEqual({ waited_seconds: MAX_WAIT_SECONDS, remaining_seconds: 160 });
    expect(pause.mock.calls).toEqual([[150_000], [540_000]]);
    expect(parseSeconds("540")).toBe(540);
    for (const bad of ["541", "-1", "1.5", "x", ""]) {
      expect(() => parseSeconds(bad)).toThrow(expect.objectContaining({ code: "INVALID_VALUE" }));
    }
  });

  it("takes either --seconds or a profile with --site", () => {
    expect(runJat(["wait", "--seconds", "1"], tmp.profilesDir)).toMatchObject({ status: 0, json: { waited_seconds: 1 } });
    expect(runJat(["wait"], tmp.profilesDir)).toMatchObject({ status: 2, json: { code: "USAGE" } });
    expect(runJat(["wait", "example", "--seconds", "1"], tmp.profilesDir)).toMatchObject({ status: 2, json: { code: "USAGE" } });
  }, SLOW);
});

describe("salary", () => {
  const profile = { salary: { TRY: { net: 100_000, gross: 140_000 }, USD: { net: 50_000, gross: 60_000 }, EUR: { net: 45_000, gross: 55_000 } } };

  it("returns chooseSalary's figure and refuses other currencies", () => {
    expect(salaryFor(profile, { currency: null, country: "TR" })).toEqual({ ok: true, currency: "TRY", basis: "net", period: "monthly", amount: 100_000 });
    expect(salaryFor(profile, { currency: "usd", range: true })).toMatchObject({ basis: "gross", min: 60_000, max: 69_000 });
    expect(() => salaryFor(profile, { currency: "GBP" })).toThrow(expect.objectContaining({ code: "SALARY_CURRENCY_UNSUPPORTED" }));
  });

  it("maps the options", () => {
    const r = runJat(["salary", "example", "--currency", "EUR", "--basis", "net", "--period", "monthly"], tmp.profilesDir);
    expect(r).toMatchObject({ status: 0, json: { ok: true, currency: "EUR", basis: "net", period: "monthly" } });
    expect(runJat(["salary", "example", "--currency", "GBP"], tmp.profilesDir)).toMatchObject({
      status: 2,
      json: { code: "SALARY_CURRENCY_UNSUPPORTED", currency: "GBP" },
    });
  }, SLOW);
});
