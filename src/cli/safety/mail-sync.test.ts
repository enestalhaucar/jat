import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type CliFixture, cliFixture, minutes, NOW, refusalOf } from "@/cli/testing";

/** A run needs a fresh mail sync (RULES §8). */

let fx: CliFixture;
beforeEach(() => {
  fx = cliFixture();
  fx.preflight();
});
afterEach(() => fx.cleanup());

describe("run start needs a fresh mail sync", () => {
  it.each(["real", "dry"] as const)("%s mode", (mode) => {
    const start = (now = NOW) => fx.start(mode, { now, synced: false, force: true });
    fx.mailSync(minutes(-121));
    expect(refusalOf(start)).toMatchObject({ code: "MAIL_SYNC_REQUIRED", details: { state: "stale" } });
    fx.mailSync(minutes(-5), "MAIL_CONNECT_FAILED");
    expect(refusalOf(start)).toMatchObject({ code: "MAIL_SYNC_REQUIRED", details: { state: "error", last_error: "MAIL_CONNECT_FAILED" } });
    fx.db.prepare("DELETE FROM mail_sync").run();
    expect(refusalOf(start)).toMatchObject({ code: "MAIL_SYNC_REQUIRED", details: { state: "missing" } });
    fx.mailSync(minutes(-119));
    expect(start()).toMatchObject({ mode });
  });
});
