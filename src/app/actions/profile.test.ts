import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setProfileAction } from "@/app/actions/profile";
import { PROFILE_COOKIE } from "@/io/profile/current";
import { type TempProfiles, useTempProfiles } from "@/io/profile/testing";

const set = vi.hoisted(() => vi.fn());
vi.mock("next/headers", () => ({ cookies: () => Promise.resolve({ set }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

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
