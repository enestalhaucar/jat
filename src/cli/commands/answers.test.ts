import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addAnswer } from "@/cli/commands/answers";
import { loadProfileOrThrow } from "@/io/profile/load";
import { runJat, type TempProfiles, useTempProfiles } from "@/io/profile/testing";

let tmp: TempProfiles;
beforeEach(() => {
  tmp = useTempProfiles();
});
afterEach(() => tmp.cleanup());

describe("answers add", () => {
  it("appends, dedupes by normalized question and replaces the answer", async () => {
    expect(await addAnswer("example", "Do you have a valid passport?", "Yes")).toMatchObject({ status: "added", changed: true });
    expect(await addAnswer("example", "do you have a VALID passport", "Yes")).toMatchObject({ status: "unchanged", changed: false });
    expect(await addAnswer("example", "Do you have a valid passport?", "No")).toMatchObject({ status: "updated", changed: true });
    expect(loadProfileOrThrow("example").answers.custom).toEqual([{ question: "Do you have a valid passport?", answer: "No" }]);
  });

  it("rejects empty text", async () => {
    await expect(addAnswer("example", "  ", "x")).rejects.toMatchObject({ code: "INVALID_VALUE" });
  });

  it("works through the CLI", () => {
    const r = runJat(["answers", "add", "example", "--question", "Earliest start?", "--answer", "2 hafta"], tmp.profilesDir);
    expect(r.status).toBe(0);
    expect(r.json).toMatchObject({ ok: true, status: "added", question: "Earliest start?", answer: "2 hafta" });
    expect(runJat(["answers", "add", "example", "--question", "x"], tmp.profilesDir)).toMatchObject({ status: 2, json: { code: "USAGE" } });
  });
});
