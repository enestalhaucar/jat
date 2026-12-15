import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type CliFixture, cliFixture } from "@/cli/testing";

/** A cover letter in the folder is checked before the submit (RULES §6.2). */

const code = (c: string) => expect.objectContaining({ code: c });

let fx: CliFixture;
beforeEach(() => {
  fx = cliFixture();
  fx.preflight();
});
afterEach(() => fx.cleanup());

describe("a cover letter in the folder is checked before the submit", () => {
  const withCover = (text: string, file = "cover.md") => {
    const run = fx.start("real");
    const appId = fx.posting({ company: "Zyntrix Labs", title: "Backend Developer" });
    const p = fx.ready(appId, run.run_id);
    writeFileSync(path.join(p.folder, file), text);
    return { p, apply: () => fx.applying(appId, run.run_id) };
  };

  it.each([
    ["COVER_FABRICATION", "I have 9 years of Kubernetes experience."],
    ["COVER_TOO_LONG", "I built services in Java. ".repeat(50)],
    ["COVER_NOT_ENGLISH", "I build services in Java, çünkü işim bu ve çok güzel görünüyor."],
  ])("%s", (expected, text) => {
    const { p, apply } = withCover(text);
    expect(apply).toThrow(code(expected));
    rmSync(p.cover_path); // an optional letter may be left out
    expect(apply()).toMatchObject({ status: "applying" });
  });

  it("the copy that is uploaded as a file is checked too", () => {
    expect(withCover("I have 9 years of Kubernetes experience.", "cover.txt").apply).toThrow(code("COVER_FABRICATION"));
  });

  it("the job's own company and title are allowed", () => {
    const { apply } = withCover("I build REST APIs in Java. I am applying for the Backend Developer role at Zyntrix Labs.");
    expect(apply()).toMatchObject({ status: "applying" });
  });
});
