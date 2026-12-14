import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ProfileError } from "@/io/profile/errors";
import { existingProfileDir, isValidProfileName, profileDirFor } from "@/io/profile/names";
import { type TempProfiles, useTempProfiles } from "@/io/profile/testing";

let tmp: TempProfiles;
beforeEach(() => {
  tmp = useTempProfiles();
});
afterEach(() => tmp.cleanup());

describe("profile names", () => {
  it.each(["example", "enes", "ali-2", "a"])("accepts %s", (name) => {
    expect(isValidProfileName(name)).toBe(true);
    expect(profileDirFor(name)).toBe(path.join(tmp.profilesDir, name));
  });

  it.each(["../x", "Enes", "a/b", "..", ".", "", "a b", "a_b", "x/../../etc", "ä", "a".repeat(65)])("rejects %j", (name) => {
    expect(isValidProfileName(name)).toBe(false);
    expect(() => profileDirFor(name)).toThrow(expect.objectContaining({ code: "INVALID_PROFILE_NAME" }) as unknown as Error);
  });

  it("reports a missing profile as PROFILE_NOT_FOUND", () => {
    expect(existingProfileDir("example")).toBe(tmp.dir());
    try {
      existingProfileDir("nobody");
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ProfileError);
      expect((err as ProfileError).code).toBe("PROFILE_NOT_FOUND");
    }
  });
});
