import { writeFileSync } from "node:fs";
import path from "node:path";
import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseEnv, readMailConfig } from "@/io/mail/env";
import { MailError } from "@/io/mail/errors";
import { TEST_PASSWORD, writeEnv } from "@/io/mail/testing";
import { type TempProfiles, useTempProfiles } from "@/io/profile/testing";

let tmp: TempProfiles;
beforeEach(() => {
  tmp = useTempProfiles(["example"]);
});
afterEach(() => tmp.cleanup());

function failure(): MailError {
  try {
    readMailConfig("example");
  } catch (err) {
    if (err instanceof MailError) return err;
    throw err;
  }
  throw new Error("expected a MailError");
}

describe("parseEnv", () => {
  it("handles comments, export, quotes and = or # inside a value", () => {
    const env = parseEnv('﻿# c\n\nexport A = "x y"\r\nB=a=b#c\nC=\'q\'\nnot a line\nD=\n');
    expect(Object.fromEntries(env)).toEqual({ A: "x y", B: "a=b#c", C: "q", D: "" });
  });
});

describe("readMailConfig", () => {
  it("reads the settings, defaults the port and leaves process.env alone", () => {
    writeEnv(tmp.dir(), { JAT_IMAP_PORT: null });
    const config = readMailConfig("example");
    expect(config).toMatchObject({ host: "imap.example.test", port: 993, user: "owner.jobs@example.test" });
    expect(config.password.reveal()).toBe(TEST_PASSWORD);
    expect(Object.keys(process.env).filter((k) => k.startsWith("JAT_IMAP"))).toEqual([]);
  });

  it("printing the config never shows the password", () => {
    writeEnv(tmp.dir());
    const config = readMailConfig("example");
    expect(`${JSON.stringify(config)} ${inspect(config, { depth: 5 })} ${config.password}`).not.toContain(TEST_PASSWORD);
  });

  it("joins a Gmail app password copied in groups", () => {
    writeEnv(tmp.dir(), { JAT_IMAP_PASSWORD: "abcd efgh ijkl mnop" });
    expect(readMailConfig("example").password.reveal()).toBe("abcdefghijklmnop");
  });

  it("no .env → MAIL_NOT_CONFIGURED", () => {
    expect(failure().code).toBe("MAIL_NOT_CONFIGURED");
  });

  it("the untouched template names every field still to fill", () => {
    writeFileSync(path.join(tmp.dir(), ".env"), "JAT_IMAP_HOST=imap.gmail.com\nJAT_IMAP_USER=adsoyad.jobs@gmail.com\nJAT_IMAP_PASSWORD=\n");
    expect(failure()).toMatchObject({ code: "MAIL_NOT_CONFIGURED", details: { keys: ["JAT_IMAP_PASSWORD", "JAT_IMAP_USER"] } });
  });

  it.each(["JAT_IMAP_HOST", "JAT_IMAP_PORT"])("the password pasted into %s is not echoed", (key) => {
    writeEnv(tmp.dir(), { [key]: `${TEST_PASSWORD}!` });
    const err = failure();
    expect(err).toMatchObject({ code: "MAIL_NOT_CONFIGURED", details: { keys: [key] } });
    expect(`${err.message} ${JSON.stringify(err.details)}`).not.toContain(TEST_PASSWORD);
  });
});
