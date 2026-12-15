import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seedProfile } from "@/cli/commands/dev-seed";
import { getApplication, listBlockedItems, listStatusEvents } from "@/io/db/repo";
import { openTempDb, type TempDb } from "@/io/db/repo/test-db";
import { resolveUncertainSubmit, setStatus } from "@/io/dashboard/application-actions";
import { changeBlacklist } from "@/io/profile/settings-form";
import { useTempProfiles, type TempProfiles } from "@/io/profile/testing";

let t: TempDb;
let tp: TempProfiles;
beforeEach(() => {
  tp = useTempProfiles();
  t = openTempDb();
  seedProfile(t.db, "example", "full", new Date("2026-12-14T12:00:00.000Z"));
});
afterEach(() => {
  t.cleanup();
  tp.cleanup();
});

function idOf(company: string): number {
  return Number(t.db.prepare("SELECT a.id FROM applications a JOIN jobs j ON j.id = a.job_id WHERE j.company = ?").get(company)!.id);
}

const blacklistText = () => readFileSync(path.join(tp.dir(), "blacklist.yaml"), "utf8");

describe("setStatus", () => {
  it("writes the change and a status_event by user", async () => {
    const id = idOf("Contoso"); // applied (receipt mail)
    const out = await setStatus(t.db, "example", id, "interview");
    expect(out.ok).toBe(true);
    expect(getApplication(t.db, "example", id)!.status).toBe("interview");
    const last = listStatusEvents(t.db, "example", id).at(-1)!;
    expect(last).toMatchObject({ fromStatus: "applied", toStatus: "interview", by: "user" });
  });

  it("refuses an illegal change in Turkish and writes nothing", async () => {
    const id = idOf("Cyberdyne"); // queued
    const before = listStatusEvents(t.db, "example", id).length;
    const out = await setStatus(t.db, "example", id, "interview");
    expect(out).toEqual({ ok: false, error: expect.stringContaining("bu durumdan bu duruma geçilemez") });
    expect(getApplication(t.db, "example", id)!.status).toBe("queued");
    expect(listStatusEvents(t.db, "example", id)).toHaveLength(before);
  });

  it("refuses machine-only and unknown statuses", async () => {
    const id = idOf("Contoso");
    expect((await setStatus(t.db, "example", id, "applying")).ok).toBe(false);
    expect((await setStatus(t.db, "example", id, "blocked")).ok).toBe(false);
    expect(await setStatus(t.db, "example", id, "nonsense")).toEqual({ ok: false, error: "Geçersiz durum." });
    expect(getApplication(t.db, "example", id)!.status).toBe("applied");
  });

  it("does not approve blocked applications here", async () => {
    const id = idOf("Massive Dynamic"); // blocked, QUESTION_NOT_IN_BANK
    const out = await setStatus(t.db, "example", id, "applied");
    expect(out.ok).toBe(false);
    expect(getApplication(t.db, "example", id)!.status).toBe("blocked");
  });

  it("rejected blacklists the job with reason red", async () => {
    const id = idOf("Contoso");
    const url = t.db.prepare("SELECT j.url FROM jobs j JOIN applications a ON a.job_id = j.id WHERE a.id = ?").get(id)!.url as string;
    const out = await setStatus(t.db, "example", id, "rejected");
    expect(out).toMatchObject({ ok: true });
    expect(getApplication(t.db, "example", id)!.status).toBe("rejected");
    const text = blacklistText();
    expect(text).toContain(url);
    expect(text).toContain("red");
    // repeating is harmless
    expect((await setStatus(t.db, "example", id, "rejected")).ok).toBe(true);
    expect(blacklistText().split(url).length).toBe(2);
  });

  it("taking back a rejection that came from a mail removes the mail's blacklist entry, not the owner's", async () => {
    const job = (company: string) => {
      const id = idOf(company);
      const url = t.db.prepare("SELECT j.url FROM jobs j JOIN applications a ON a.job_id = j.id WHERE a.id = ?").get(id)!.url as string;
      return { id, url };
    };
    const wrong = job("Umbrella Yazılım"); // rejected by a mail in the seed
    await changeBlacklist("example", "add", "job", wrong.url, "red");
    expect(await setStatus(t.db, "example", wrong.id, "interview")).toMatchObject({ ok: true });
    expect(blacklistText()).not.toContain(wrong.url);

    const own = job("Contoso");
    await setStatus(t.db, "example", own.id, "rejected");
    await setStatus(t.db, "example", own.id, "applied");
    expect(blacklistText()).toContain(own.url);
  });

  it("is a no-op for the current status", async () => {
    const id = idOf("Contoso");
    const before = listStatusEvents(t.db, "example", id).length;
    expect(await setStatus(t.db, "example", id, "applied")).toEqual({ ok: true, message: "Durum zaten böyle." });
    expect(listStatusEvents(t.db, "example", id)).toHaveLength(before);
  });

  it("is an error for another profile's application", async () => {
    expect(await setStatus(t.db, "nobody", idOf("Contoso"), "seen")).toEqual({ ok: false, error: "Başvuru bulunamadı." });
  });
});

describe("resolveUncertainSubmit", () => {
  it("applied: counts it as applied (by user) and closes the blocked item", async () => {
    const id = idOf("Weyland Systems");
    const out = await resolveUncertainSubmit(t.db, "example", id, "applied");
    expect(out.ok).toBe(true);
    const app = getApplication(t.db, "example", id)!;
    expect(app).toMatchObject({ status: "applied", statusReason: null });
    expect(listStatusEvents(t.db, "example", id).at(-1)).toMatchObject({ fromStatus: "blocked", toStatus: "applied", by: "user" });
    expect(listBlockedItems(t.db, "example", { applicationId: id })).toHaveLength(0);
  });

  it("queued and skipped", async () => {
    const q = idOf("Weyland Systems");
    expect((await resolveUncertainSubmit(t.db, "example", q, "queued")).ok).toBe(true);
    expect(getApplication(t.db, "example", q)).toMatchObject({ status: "queued", queueApprovedBy: null });
  });

  it("skipped records USER_SKIPPED", async () => {
    const id = idOf("Weyland Systems");
    expect((await resolveUncertainSubmit(t.db, "example", id, "skipped")).ok).toBe(true);
    expect(getApplication(t.db, "example", id)).toMatchObject({ status: "skipped", statusReason: "USER_SKIPPED" });
  });

  it("refuses other blocked reasons, other statuses and invalid choices", async () => {
    expect((await resolveUncertainSubmit(t.db, "example", idOf("Massive Dynamic"), "applied")).ok).toBe(false);
    expect((await resolveUncertainSubmit(t.db, "example", idOf("Contoso"), "queued")).ok).toBe(false);
    expect(await resolveUncertainSubmit(t.db, "example", idOf("Weyland Systems"), "retry")).toEqual({ ok: false, error: "Geçersiz seçim." });
    expect(getApplication(t.db, "example", idOf("Massive Dynamic"))!.status).toBe("blocked");
  });
});
