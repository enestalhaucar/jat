import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { uploadCvAction } from "@/app/actions/cv";
import { mailCardAction } from "@/app/actions/mail";
import { saveSettingsAction } from "@/app/actions/settings";
import { makePdf } from "@/io/cv/testing";
import { type TempDb, openTempDb } from "@/io/db/repo/test-db";
import { EXAMPLE_DIR, type TempProfiles, useTempProfiles } from "@/io/profile/testing";

const cookie = vi.hoisted(() => ({ value: "ayse" }));
vi.mock("next/headers", () => ({ cookies: () => Promise.resolve({ get: () => ({ value: cookie.value }) }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

let tp: TempProfiles;
let tdb: TempDb;
let data: string;
beforeEach(() => {
  tdb = openTempDb();
  tp = useTempProfiles(["example", "ayse", "deniz"]);
  data = mkdtempSync(path.join(os.tmpdir(), "jat-cv-action-"));
  process.env.JAT_DATA_DIR = data;
  cookie.value = "ayse";
});
afterEach(() => {
  delete process.env.JAT_DATA_DIR;
  rmSync(data, { recursive: true, force: true });
  tp.cleanup();
  tdb.cleanup();
});

const source = (profile: string) => path.join(tp.dir(profile), "cv", "source.pdf");
const upload = (profile: string, file: File | string | null) => {
  const fd = new FormData();
  fd.set("profile", profile);
  if (file !== null) fd.set("cv", file);
  return uploadCvAction(null, fd);
};
const pdf = () => new File([new Uint8Array(makePdf([["a"], ["b"]]))], "../../My CV.pdf");

describe("uploadCvAction", () => {
  it("stores a PDF for the current profile and names the next step", async () => {
    const r = await upload("ayse", pdf());
    expect(r.tone).toBe("info");
    expect(r.text).toContain("Claude Code'da `/jat-setup ayse` yaz, CV'ni .tex'e çevirip sana gösterecek");
    expect(r.text).toContain("2 sayfa");
    expect(existsSync(source("ayse"))).toBe(true);
  });

  it("refuses when the form was drawn for another profile than the one selected now", async () => {
    cookie.value = "deniz";
    expect(await upload("ayse", pdf())).toMatchObject({ tone: "error", text: expect.stringContaining("değişmiş") });
    expect(existsSync(source("ayse"))).toBe(false);
    expect(existsSync(source("deniz"))).toBe(false);
  });

  it("answers a missing, empty, fake or oversized file in Turkish", async () => {
    const text = async (file: File | string | null) => {
      const r = await upload("ayse", file);
      expect(r.tone).toBe("error");
      return r.text;
    };
    expect(await text(null)).toContain("dosya seç");
    expect(await text("cv.pdf")).toContain("dosya seç");
    expect(await text(new File([], ""))).toContain("boş");
    expect(await text(new File(["<html>"], "cv.pdf"))).toContain("PDF değil");
    expect(await text(new File([new Uint8Array(5 * 1024 * 1024 + 1)], "cv.pdf"))).toContain("5 MB");
    expect(existsSync(source("ayse"))).toBe(false);
  });
});

describe("the tracked example profile", () => {
  const unchanged = () =>
    expect(readFileSync(path.join(tp.dir(), "profile.yaml"), "utf8")).toBe(readFileSync(path.join(EXAMPLE_DIR, "profile.yaml"), "utf8"));
  beforeEach(() => {
    tp.cleanup();
    tp = useTempProfiles(["example"]);
  });

  it("takes no e-mail address", async () => {
    const fd = new FormData();
    fd.set("address", "ayse.kaya@gmail.com");
    expect(await mailCardAction({ status: "idle", errors: {} }, fd)).toMatchObject({ status: "error", message: expect.stringContaining("Örnek profil") });
    unchanged();
  });

  it("takes no settings", async () => {
    const fd = new FormData();
    fd.set("name", "Ayse Kaya");
    const r = await saveSettingsAction({ status: "idle", errors: {} }, fd);
    expect(r).toMatchObject({ status: "error", message: expect.stringContaining("Örnek profil") });
    unchanged();
  });
});
