import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { confirmLinkedinCvAction, saveCvSettingsAction, uploadCvAction } from "@/app/actions/cv";
import { GET as getCv } from "@/app/api/cv/route";
import { mailCardAction } from "@/app/actions/mail";
import { saveSettingsAction } from "@/app/actions/settings";
import { PREFLIGHT_KV_KEY, type PreflightReport } from "@/core/profile/preflight";
import { makePdf } from "@/io/cv/testing";
import { confirmedLinkedinCv } from "@/io/cv/linkedin";
import { loadCvView } from "@/io/cv/view";
import { loadLinkedinCvView } from "@/io/dashboard/linkedin-cv";
import { kvGet } from "@/io/db/repo";
import { type TempDb, openTempDb } from "@/io/db/repo/test-db";
import { loadProfileOrThrow } from "@/io/profile/load";
import { updateProfileFile } from "@/io/profile/save";
import { EXAMPLE_DIR, type TempProfiles, useTempProfiles } from "@/io/profile/testing";

const cookie = vi.hoisted(() => ({ value: "ayse" }));
vi.mock("next/headers", () => ({ cookies: () => Promise.resolve({ get: () => ({ value: cookie.value }) }) }));
// The dashboard's bundle cannot read tech-terms.txt: the fabrication check belongs to the CLI.
vi.mock("@/core/cv/fabrication", () => ({
  compareSegments: () => {
    throw new Error("not available in the dashboard");
  },
}));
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
const WORDS = Array.from({ length: 12 }, (_, i) => `Built service number ${i} with Java and Docker`);
const pdf = () => new File([new Uint8Array(makePdf([WORDS, ["b"]]))], "../../My CV.pdf");
const choose = (profile: string, mode: string, maxPages: string) => {
  const fd = new FormData();
  fd.set("profile", profile);
  fd.set("mode", mode);
  fd.set("max_pages", maxPages);
  return saveCvSettingsAction(null, fd);
};
const cvProblems = () =>
  kvGet<PreflightReport>(tdb.db, "ayse", PREFLIGHT_KV_KEY)!.value.problems.filter((p) => p.file.startsWith("cv/")).map((p) => p.code);

describe("uploadCvAction", () => {
  it("stores a PDF that is sent as it is, and the checklist knows at once", async () => {
    expect(await upload("ayse", pdf())).toMatchObject({ tone: "ok", text: expect.stringContaining("hiç değiştirilmeden gönderilecek") });
    expect(cvProblems()).toEqual([]);
    expect(await upload("ayse", new File([new Uint8Array(makePdf([["scan"]]))], "cv.pdf"))).toMatchObject({ tone: "error" });
    expect(cvProblems()).toEqual(["CV_TEXT_UNREADABLE"]);
  });

  it("with tailoring it names the next step", async () => {
    expect(await choose("ayse", "tailored", "2")).toMatchObject({ tone: "ok" });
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

describe("saveCvSettingsAction", () => {
  const cv = () => loadProfileOrThrow("ayse").profile.cv;

  it("saves the choice and checks the CV under it", async () => {
    await upload("ayse", pdf());
    expect(await choose("ayse", "as_is", "1")).toMatchObject({ tone: "ok" });
    expect(cv()).toEqual({ mode: "as_is", max_pages: 1 });
    expect(cvProblems()).toEqual(["CV_TOO_MANY_PAGES"]);
    await choose("ayse", "as_is", "2");
    expect(cvProblems()).toEqual([]);
    await choose("ayse", "tailored", "2");
    expect(cvProblems()).toEqual(["CV_IS_EXAMPLE"]); // tailoring needs a main.tex of the owner's own
  });

  it("works for a profile from before the setting", async () => {
    const file = path.join(tp.dir("ayse"), "profile.yaml");
    const old = readFileSync(file, "utf8").replace(/^cv:\n(?: {2}.*\n)+\n/m, "");
    expect(old).not.toMatch(/^cv:/m);
    writeFileSync(file, old);
    await upload("ayse", pdf());
    expect(await choose("ayse", "tailored", "3")).toMatchObject({ tone: "ok" });
    expect(readFileSync(file, "utf8")).toBe(`${old}\ncv:\n  mode: "tailored"\n  max_pages: 3\n`);
  });

  it("refuses other values, another profile and the template", async () => {
    const before = cv();
    expect(await choose("ayse", "other", "2")).toMatchObject({ tone: "error" });
    expect(await choose("ayse", "as_is", "9")).toMatchObject({ tone: "error" });
    expect(await choose("deniz", "tailored", "2")).toMatchObject({ tone: "error", text: expect.stringContaining("değişmiş") });
    expect(cv()).toEqual(before);
  });
});

describe("the CV for LinkedIn Easy Apply", () => {
  const download = () => getCv(new Request("http://127.0.0.1/api/cv?file=linkedin"));
  const confirm = (profile: string, cv: { name: string; hash: string }) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries({ profile, ...cv })) fd.set(k, v);
    return confirmLinkedinCvAction(null, fd);
  };

  it("downloads under the sending name and is confirmed by the owner, for the selected profile only", async () => {
    await updateProfileFile("ayse", "profile", (doc) => {
      doc.set("name", "Ayşe Kaya");
      doc.setIn(["linkedin_easy_apply", "enabled"], true);
    });
    expect((await download()).status).toBe(404);
    await upload("ayse", pdf());
    const response = await download();
    expect(response.headers.get("Content-Disposition")).toBe('attachment; filename="Ayse-Kaya-CV.pdf"');
    expect(Buffer.from(await response.arrayBuffer()).equals(readFileSync(source("ayse")))).toBe(true);

    const { cv } = loadLinkedinCvView(tdb.db, "ayse", await loadCvView(tdb.db, "ayse"))!;
    expect(await confirm("deniz", cv!)).toMatchObject({ tone: "error", text: expect.stringContaining("değişmiş") });
    expect(await confirm("ayse", { ...cv!, hash: "0" })).toMatchObject({ tone: "error" });
    expect(confirmedLinkedinCv(tdb.db, "ayse")).toBeNull();
    expect(await confirm("ayse", cv!)).toMatchObject({ tone: "ok", text: expect.stringContaining("Ayse-Kaya-CV.pdf") });
    expect(confirmedLinkedinCv(tdb.db, "ayse")).toMatchObject({ hash: cv!.hash, file_name: "Ayse-Kaya-CV.pdf" });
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

  it("takes no CV choice", async () => {
    expect(await choose("example", "tailored", "2")).toMatchObject({ tone: "error", text: expect.stringContaining("Örnek profil") });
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
