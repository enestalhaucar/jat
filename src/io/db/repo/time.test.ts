import { describe, expect, it } from "vitest";
import { localDayRange } from "@/io/db/repo/time";

describe("localDayRange", () => {
  it("uses the local calendar day in Istanbul (UTC+3)", () => {
    // 22:30 UTC on the 13th is 01:30 on the 14th in Istanbul.
    const r = localDayRange(new Date("2026-12-13T22:30:00.000Z"), "Europe/Istanbul");
    expect(r.start.toISOString()).toBe("2026-12-13T21:00:00.000Z");
    expect(r.end.toISOString()).toBe("2026-12-14T21:00:00.000Z");
  });

  it("puts 23:59 local in the same day and 00:00 local in the next", () => {
    const late = localDayRange(new Date("2026-12-14T20:59:59.999Z"), "Europe/Istanbul");
    const midnight = localDayRange(new Date("2026-12-14T21:00:00.000Z"), "Europe/Istanbul");
    expect(late.start.toISOString()).toBe("2026-12-13T21:00:00.000Z");
    expect(midnight.start.toISOString()).toBe("2026-12-14T21:00:00.000Z");
  });

  it("handles a DST day (Berlin, 23 hours on 2026-03-29)", () => {
    const r = localDayRange(new Date("2026-03-29T12:00:00.000Z"), "Europe/Berlin");
    expect(r.start.toISOString()).toBe("2026-03-28T23:00:00.000Z");
    expect(r.end.toISOString()).toBe("2026-03-29T22:00:00.000Z");
  });

  it("crosses month and year ends and works west of UTC", () => {
    const r = localDayRange(new Date("2027-01-01T03:00:00.000Z"), "America/New_York");
    expect(r.start.toISOString()).toBe("2026-12-31T05:00:00.000Z");
    expect(r.end.toISOString()).toBe("2027-01-01T05:00:00.000Z");
  });

  it("throws for an unknown zone", () => {
    expect(() => localDayRange(new Date(), "Mars/Olympus")).toThrow(RangeError);
  });
});
