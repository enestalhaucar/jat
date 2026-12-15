import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createProfileAction, setProfileAction } from "@/app/actions/profile";
import { PREFLIGHT_KV_KEY, type PreflightReport } from "@/core/profile/preflight";
import { kvGet } from "@/io/db/repo";
import { type TempDb, openTempDb } from "@/io/db/repo/test-db";
import { PROFILE_COOKIE } from "@/io/profile/current";
import { type TempProfiles, useTempProfiles } from "@/io/profile/testing";

const set = vi.hoisted(() => vi.fn());
vi.mock("next/headers", () => ({ cookies: () => Promise.resolve({ set }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));

let tp: TempProfiles;
beforeEach(() => {
  tp = useTempProfiles(["example", "ayse"]);
  set.mockClear();
});
afterEach(() => tp.cleanup());

function pick(name: string): Promise<void> {
  const fd = new FormData();
  fd.set("profile", name);
  return setProfileAction(fd);
}

describe("setProfileAction", () => {
  it("stores the profile in a SameSite=Strict, httpOnly cookie", async () => {
    await pick("ayse");
    expect(set).toHaveBeenCalledExactlyOnceWith(PROFILE_COOKIE, "ayse", { httpOnly: true, sameSite: "strict", path: "/" });
  });

  it("ignores a profile that does not exist", async () => {
    await pick("../etc");
    await pick("nobody");
    expect(set).not.toHaveBeenCalled();
  });
});

describe("createProfileAction", () => {
  let tdb: TempDb;
  beforeEach(() => {
    tdb = openTempDb();
  });
  afterEach(() => tdb.cleanup());
  const create = (name?: string) => {
    const fd = new FormData();
    if (name !== undefined) fd.set("name", name);
    return createProfileAction({ name: "" }, fd);
  };

  it("creates the profile, switches to it and fills the checklist with what is missing", async () => {
    await expect(create(" deniz ")).rejects.toThrow("REDIRECT /");
    expect(readdirSync(tp.dir("deniz")).sort()).toEqual(["answers.yaml", "blacklist.yaml", "cv", "profile.yaml"]);
    expect(set).toHaveBeenCalledExactlyOnceWith(PROFILE_COOKIE, "deniz", expect.objectContaining({ httpOnly: true }));
    const report = kvGet<PreflightReport>(tdb.db, "deniz", PREFLIGHT_KV_KEY)!.value;
    expect(report).toMatchObject({ ok: false, checks: ["fields", "cv", "mail"] });
    expect(report.problems.map((p) => p.code)).toContain("CV_MISSING");
  });

  it("answers bad and taken names in Turkish, keeps what was typed and changes nothing", async () => {
    for (const name of ["Ayşe", "../x", ""]) {
      expect(await create(name)).toEqual({ name, error: expect.stringContaining("küçük harf") });
    }
    expect((await create()).error).toContain("küçük harf");
    expect((await create("ayse")).error).toContain("kullanılıyor");
    expect(readdirSync(tp.profilesDir).sort()).toEqual(["ayse", "example"]);
    expect(existsSync(path.join(tp.root, "x"))).toBe(false);
    expect(set).not.toHaveBeenCalled();
  });
});
