import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seedProfile } from "@/cli/commands/dev-seed";
import { updateApplication } from "@/io/db/repo";
import { openTempDb, type TempDb } from "@/io/db/repo/test-db";
import { existingFiles, readFolderText, resolveApplicationFile } from "@/io/dashboard/files";

let t: TempDb;
let data: string;
let outside: string;
beforeEach(() => {
  t = openTempDb();
  data = mkdtempSync(path.join(os.tmpdir(), "jat-files-"));
  outside = mkdtempSync(path.join(os.tmpdir(), "jat-outside-"));
  process.env.JAT_DATA_DIR = data;
  seedProfile(t.db, "example", "full", new Date("2026-12-14T12:00:00.000Z"));
  seedProfile(t.db, "other", "full", new Date("2026-12-14T12:00:00.000Z"));
});
afterEach(() => {
  t.cleanup();
  delete process.env.JAT_DATA_DIR;
  rmSync(data, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

function firstApp(profile: string): number {
  return Number(t.db.prepare("SELECT MIN(id) AS id FROM applications WHERE profile = ?").get(profile)!.id);
}

function makeFolder(profile: string, id: number, name = "2026-12-14-acme-1"): string {
  const dir = path.join(data, profile, "applications", name);
  mkdirSync(dir, { recursive: true });
  updateApplication(t.db, profile, id, { folder: dir });
  return dir;
}

describe("resolveApplicationFile", () => {
  it("serves the five known names with their content types", () => {
    const id = firstApp("example");
    const dir = makeFolder("example", id);
    for (const n of ["cv.pdf", "cover.md", "answers.json", "confirmation.png", "job.json"]) writeFileSync(path.join(dir, n), "x");
    expect(resolveApplicationFile(t.db, "example", String(id), "cv.pdf")).toMatchObject({ contentType: "application/pdf" });
    expect(resolveApplicationFile(t.db, "example", String(id), "confirmation.png")).toMatchObject({ contentType: "image/png" });
    expect(resolveApplicationFile(t.db, "example", String(id), "answers.json")!.contentType).toContain("application/json");
    expect(resolveApplicationFile(t.db, "example", String(id), "cover.md")!.contentType).toContain("text/plain");
    expect(existingFiles("example", dir)).toEqual({ "cv.pdf": true, "cover.md": true, "answers.json": true, "confirmation.png": true, "job.json": true });
  });

  it("accepts a folder stored relative to the data dir", () => {
    const id = firstApp("example");
    const dir = makeFolder("example", id);
    writeFileSync(path.join(dir, "cv.pdf"), "x");
    updateApplication(t.db, "example", id, { folder: path.relative(data, dir) });
    expect(resolveApplicationFile(t.db, "example", String(id), "cv.pdf")).not.toBeNull();
  });

  it("cv.pdf is the stored CV, also under the owner's name; a stored path never leaves the folder", () => {
    const id = firstApp("example");
    const dir = makeFolder("example", id);
    writeFileSync(path.join(dir, "cv.pdf"), "an earlier, tailored one");
    writeFileSync(path.join(dir, "Ayse-Kaya-CV.pdf"), "x");
    writeFileSync(path.join(data, "example", "applications", "other.pdf"), "x");
    const stored = path.join(path.relative(data, dir), "Ayse-Kaya-CV.pdf");
    updateApplication(t.db, "example", id, { cvPdfPath: stored });
    const file = resolveApplicationFile(t.db, "example", String(id), "cv.pdf");
    expect(file).toMatchObject({ name: "Ayse-Kaya-CV.pdf", contentType: "application/pdf" });
    expect(path.basename(file!.path)).toBe("Ayse-Kaya-CV.pdf");
    expect(existingFiles("example", dir, stored)["cv.pdf"]).toBe(true);
    expect(resolveApplicationFile(t.db, "example", String(id), "Ayse-Kaya-CV.pdf")).toBeNull();
    for (const bad of ["../other.pdf", "job.json"]) {
      updateApplication(t.db, "example", id, { cvPdfPath: path.join(path.relative(data, dir), bad) });
      expect(path.basename(resolveApplicationFile(t.db, "example", String(id), "cv.pdf")?.path ?? "cv.pdf"), bad).toBe("cv.pdf");
    }
  });

  it("refuses unknown names and traversal in the name", () => {
    const id = firstApp("example");
    const dir = makeFolder("example", id);
    writeFileSync(path.join(dir, "cv.tex"), "x");
    writeFileSync(path.join(dir, "secret.txt"), "x");
    writeFileSync(path.join(data, "example", "applications", "cv.pdf"), "x");
    for (const name of ["cv.tex", "secret.txt", "../cv.pdf", "..%2fcv.pdf", "..%2f..%2fjat.db", "/etc/passwd", "cv.pdf/", "CV.PDF", "", null, undefined, "__proto__", "toString"]) {
      expect(resolveApplicationFile(t.db, "example", String(id), name)).toBeNull();
    }
  });

  it("refuses odd app ids", () => {
    const id = firstApp("example");
    const dir = makeFolder("example", id);
    writeFileSync(path.join(dir, "cv.pdf"), "x");
    for (const bad of ["abc", "-1", "0", "1e2", `${id}; DROP`, "", null, "9999999999999999999999"]) {
      expect(resolveApplicationFile(t.db, "example", bad, "cv.pdf")).toBeNull();
    }
  });

  it("refuses a stored folder that points outside the applications root", () => {
    const id = firstApp("example");
    writeFileSync(path.join(outside, "cv.pdf"), "x");
    updateApplication(t.db, "example", id, { folder: outside });
    expect(resolveApplicationFile(t.db, "example", String(id), "cv.pdf")).toBeNull();
    updateApplication(t.db, "example", id, { folder: path.join(data, "example", "applications", "..", "..", "..", path.basename(outside)) });
    expect(resolveApplicationFile(t.db, "example", String(id), "cv.pdf")).toBeNull();
    // the applications root itself is not an application folder
    mkdirSync(path.join(data, "example", "applications"), { recursive: true });
    writeFileSync(path.join(data, "example", "applications", "cv.pdf"), "x");
    updateApplication(t.db, "example", id, { folder: path.join(data, "example", "applications") });
    expect(resolveApplicationFile(t.db, "example", String(id), "cv.pdf")).toBeNull();
  });

  it("refuses a file that is a symlink out of the root, and a folder that is one", () => {
    const id = firstApp("example");
    const dir = makeFolder("example", id);
    writeFileSync(path.join(outside, "target.pdf"), "secret");
    symlinkSync(path.join(outside, "target.pdf"), path.join(dir, "cv.pdf"));
    expect(resolveApplicationFile(t.db, "example", String(id), "cv.pdf")).toBeNull();
    expect(readFolderText("example", dir, "cover.md")).toBeNull();

    const linkedFolder = path.join(data, "example", "applications", "linked");
    symlinkSync(outside, linkedFolder);
    writeFileSync(path.join(outside, "cover.md"), "secret");
    updateApplication(t.db, "example", id, { folder: linkedFolder });
    expect(resolveApplicationFile(t.db, "example", String(id), "cover.md")).toBeNull();
  });

  it("does not serve another profile's application or a folder of another profile", () => {
    const otherId = firstApp("other");
    const dir = makeFolder("other", otherId);
    writeFileSync(path.join(dir, "cv.pdf"), "x");
    expect(resolveApplicationFile(t.db, "other", String(otherId), "cv.pdf")).not.toBeNull();
    expect(resolveApplicationFile(t.db, "example", String(otherId), "cv.pdf")).toBeNull();
    // an example application whose stored folder is in the other profile's tree
    const id = firstApp("example");
    updateApplication(t.db, "example", id, { folder: dir });
    expect(resolveApplicationFile(t.db, "example", String(id), "cv.pdf")).toBeNull();
  });

  it("is null for a missing file, a directory with the file's name, and no folder", () => {
    const id = firstApp("example");
    expect(resolveApplicationFile(t.db, "example", String(id), "cv.pdf")).toBeNull();
    const dir = makeFolder("example", id);
    expect(resolveApplicationFile(t.db, "example", String(id), "cv.pdf")).toBeNull();
    mkdirSync(path.join(dir, "cv.pdf"));
    expect(resolveApplicationFile(t.db, "example", String(id), "cv.pdf")).toBeNull();
  });

  it("reads text files capped and only through the same checks", () => {
    const id = firstApp("example");
    const dir = makeFolder("example", id);
    writeFileSync(path.join(dir, "cover.md"), "Dear team");
    expect(readFolderText("example", dir, "cover.md")).toBe("Dear team");
    expect(readFolderText("other", dir, "cover.md")).toBeNull();
  });
});
