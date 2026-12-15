import { createRequire } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import nextConfig from "../../next.config";
import { mailCardAction } from "@/app/actions/mail";
import SettingsPage from "@/app/(dash)/settings/page";
import { closeAllDbs } from "@/io/db/client";
import { type TempDb, openTempDb } from "@/io/db/repo/test-db";
import { Secret, writeMailConfig } from "@/io/mail/env";
import { TEST_PASSWORD } from "@/io/mail/testing";
import { type TempProfiles, useTempProfiles } from "@/io/profile/testing";

/** The mailbox password on its way through Next: terminal, action result, HTML. */

vi.mock("@/app/current-profile", () => ({ getProfileContext: () => Promise.resolve({ profiles: ["example"], current: "example" }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

let tmp: TempProfiles;
let t: TempDb;
beforeEach(() => {
  t = openTempDb();
  tmp = useTempProfiles(["example"]);
});
afterEach(() => {
  vi.restoreAllMocks();
  closeAllDbs();
  tmp.cleanup();
  t.cleanup();
});

function form(): FormData {
  const fd = new FormData();
  // Nothing listens on port 1 of this machine: the real client, refused at once.
  for (const [k, v] of Object.entries({ address: "owner@example.test", host: "127.0.0.1", port: "1", password: TEST_PASSWORD })) fd.set(k, v);
  return fd;
}

describe("next dev", () => {
  it("does not log server actions", () => {
    expect(nextConfig.logging).toMatchObject({ serverFunctions: false });
  });

  it("and if it did, its formatter would not print what a FormData holds", () => {
    const require = createRequire(import.meta.url);
    const { formatArgs } = require("next/dist/server/dev/server-action-logger") as { formatArgs(args: unknown[]): string };
    expect(formatArgs([TEST_PASSWORD])).toContain(TEST_PASSWORD); // what must never be an argument
    expect(formatArgs([{ status: "idle", errors: {} }, form()])).not.toContain(TEST_PASSWORD);
  });
});

it("the actions print nothing and return no password", async () => {
  const printed: string[] = [];
  for (const stream of [process.stdout, process.stderr]) {
    vi.spyOn(stream, "write").mockImplementation((chunk) => {
      printed.push(String(chunk));
      return true;
    });
  }
  for (const level of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, level).mockImplementation((...a) => void printed.push(a.join(" ")));
  const saved = await mailCardAction({ status: "idle", errors: {} }, form());
  const page = renderToStaticMarkup(await SettingsPage());
  const deletion = form();
  deletion.set("intent", "delete-password");
  const removed = await mailCardAction(saved, deletion);
  vi.restoreAllMocks();
  expect(saved).toMatchObject({ status: "error", message: expect.stringContaining("ECONNREFUSED") });
  expect(page).toContain("hata");
  expect(removed.status).toBe("saved");
  expect(`${printed.join("\n")} ${JSON.stringify([saved, removed])} ${page}`).not.toContain(TEST_PASSWORD);
});

it("the settings page shows that a password exists, not the password", async () => {
  await writeMailConfig("example", { host: "imap.example.test", port: 993, user: "owner@example.test", password: new Secret(TEST_PASSWORD) });
  const html = renderToStaticMarkup(createElement("div", null, await SettingsPage()));
  expect(html).toContain("Kayıtlı bir şifre var");
  expect(html).toContain("owner@example.test");
  expect(html).not.toContain(TEST_PASSWORD);
  const input = /<input[^>]*name="password"[^>]*>/.exec(html)![0];
  expect(input).toContain('type="password"');
  expect(input).toContain('autoComplete="new-password"');
  expect(input).not.toContain("value=");
});
