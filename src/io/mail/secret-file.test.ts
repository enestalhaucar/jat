import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  clearLegacyPassword,
  deleteMailPassword,
  ENV_FILE,
  mailEnvPath,
  readMailAccount,
  readMailConfig,
  Secret,
  writeMailConfig,
} from "@/io/mail/env";
import { MailError } from "@/io/mail/errors";
import { TEST_PASSWORD, writeEnv } from "@/io/mail/testing";
import { configDir } from "@/io/paths";
import { type TempProfiles, useTempProfiles } from "@/io/profile/testing";

/** RULES §12.1: the password lives outside the repo, readable only by the owner. */

const P = "example";
const guard = process.env.JAT_CONFIG_DIR;
let tmp: TempProfiles;
beforeEach(() => {
  tmp = useTempProfiles([P]);
});
afterEach(() => tmp.cleanup());

const config = (password = TEST_PASSWORD) => ({ host: "imap.example.test", port: 993, user: "owner@example.test", password: new Secret(password) });
const mode = (file: string) => (statSync(file).mode & 0o777).toString(8);
const legacyFile = () => path.join(tmp.dir(), ENV_FILE);

describe("where it is", () => {
  it("tests never point at the real home, with or without a temp profile", () => {
    expect(guard).toBeTruthy();
    expect(guard!.startsWith(homedir())).toBe(false);
    expect(mailEnvPath(P)).toBe(path.join(tmp.configDir, "example.env"));
  });

  it("is ~/.config/jat unless JAT_CONFIG_DIR says otherwise", () => {
    delete process.env.JAT_CONFIG_DIR;
    expect(configDir()).toBe(path.join(homedir(), ".config", "jat"));
    process.env.JAT_CONFIG_DIR = tmp.configDir;
  });

  it("wins over the old place; without it the old place is read", async () => {
    writeEnv(tmp.dir(), { JAT_IMAP_USER: "old@example.test", JAT_IMAP_PASSWORD: "old" });
    expect(readMailConfig(P).user).toBe("old@example.test");
    await writeMailConfig(P, config());
    expect(readMailConfig(P).user).toBe("owner@example.test");
    expect(readMailAccount(P)).toEqual({ user: "owner@example.test", host: "imap.example.test", port: 993, hasPassword: true });
  });

  it("a profile name cannot leave the folder", async () => {
    await expect(writeMailConfig("../example", config())).rejects.toMatchObject({ code: "INVALID_PROFILE_NAME" });
  });
});

describe("writing", () => {
  it("only the owner can read it, also when the folder was open before", async () => {
    mkdirSync(tmp.configDir, { mode: 0o755 });
    await writeMailConfig(P, config());
    expect(mode(tmp.configDir)).toBe("700");
    expect(mode(mailEnvPath(P))).toBe("600");
    await writeMailConfig(P, config("second"));
    expect(mode(mailEnvPath(P))).toBe("600");
    expect(readMailConfig(P).password.reveal()).toBe("second");
  });

  it.each([`a b#c=d"e'`, `"quoted"`, "'x", "$HOME `id` \\n", "şifre"])("a password comes back unchanged: %s", async (password) => {
    await writeMailConfig(P, config(password));
    expect(readMailConfig(P).password.reveal()).toBe(password);
  });

  it("a line break cannot add a setting, and the refusal does not quote the value", async () => {
    const err = await writeMailConfig(P, config(`${TEST_PASSWORD}\nJAT_IMAP_HOST="evil.test"`)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MailError);
    expect(String((err as Error).stack)).not.toContain(TEST_PASSWORD);
    expect(existsSync(mailEnvPath(P))).toBe(false);
  });
});

describe("deleting", () => {
  it("removes it from both places and from an interrupted write", async () => {
    writeEnv(tmp.dir());
    await writeMailConfig(P, config());
    const leftover = path.join(tmp.configDir, ".example.env.1.abc.tmp");
    writeFileSync(leftover, TEST_PASSWORD);
    await deleteMailPassword(P);
    expect(existsSync(mailEnvPath(P))).toBe(false);
    expect(existsSync(leftover)).toBe(false);
    const legacy = readFileSync(legacyFile(), "utf8");
    expect(legacy).not.toContain(TEST_PASSWORD);
    expect(legacy).toContain("JAT_IMAP_USER=owner.jobs@example.test");
    expect(() => readMailConfig(P)).toThrow(expect.objectContaining({ code: "MAIL_NOT_CONFIGURED", details: { keys: ["JAT_IMAP_PASSWORD"] } }));
    await deleteMailPassword(P); // nothing left: no error
  });

  it("clearing the old place without a file there creates none", async () => {
    await clearLegacyPassword(P);
    expect(existsSync(legacyFile())).toBe(false);
  });
});

it("a password on the wrong line is not shown as the address", () => {
  writeEnv(tmp.dir(), { JAT_IMAP_USER: TEST_PASSWORD });
  expect(readMailAccount(P)).toBeNull();
});
