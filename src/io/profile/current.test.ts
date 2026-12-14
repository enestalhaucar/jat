import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { listProfiles, resolveCurrentProfile } from "@/io/profile/current";
import { useTempProfiles, type TempProfiles } from "@/io/profile/testing";

let temp: TempProfiles | undefined;
afterEach(() => {
  temp?.cleanup();
  temp = undefined;
});

describe("listProfiles", () => {
  it("lists example when it is the only profile", () => {
    temp = useTempProfiles(["example"]);
    expect(listProfiles()).toEqual(["example"]);
  });

  it("hides example once another profile exists", () => {
    temp = useTempProfiles(["example", "zeynep", "ali"]);
    expect(listProfiles()).toEqual(["ali", "zeynep"]);
  });

  it("skips folders without profile.yaml and invalid names", () => {
    temp = useTempProfiles(["ali"]);
    mkdirSync(path.join(temp.profilesDir, "empty"));
    mkdirSync(path.join(temp.profilesDir, "Bad_Name"));
    writeFileSync(path.join(temp.profilesDir, "Bad_Name", "profile.yaml"), "name: x\n");
    writeFileSync(path.join(temp.profilesDir, "file.txt"), "x");
    expect(listProfiles()).toEqual(["ali"]);
  });

  it("returns [] when the profiles dir does not exist", () => {
    temp = useTempProfiles([]);
    process.env.JAT_PROFILES_DIR = path.join(temp.root, "nope");
    expect(listProfiles()).toEqual([]);
  });
});

describe("resolveCurrentProfile", () => {
  it("uses a valid cookie of a listed profile", () => {
    expect(resolveCurrentProfile("zeynep", ["ali", "zeynep"])).toBe("zeynep");
  });

  it("falls back to the first profile for an unknown cookie", () => {
    expect(resolveCurrentProfile("mehmet", ["ali", "zeynep"])).toBe("ali");
  });

  it("rejects an invalid name even if it would path-resolve", () => {
    expect(resolveCurrentProfile("../ali", ["ali", "../ali"])).toBe("ali");
    expect(resolveCurrentProfile("ALI", ["ali"])).toBe("ali");
  });

  it("falls back when there is no cookie, and is null without profiles", () => {
    expect(resolveCurrentProfile(undefined, ["ali"])).toBe("ali");
    expect(resolveCurrentProfile("ali", [])).toBeNull();
  });

  it("does not offer example through the cookie when another profile exists", () => {
    temp = useTempProfiles(["example", "ali"]);
    expect(resolveCurrentProfile("example")).toBe("ali");
  });
});
