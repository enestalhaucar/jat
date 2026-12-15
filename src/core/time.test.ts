import { describe, expect, it } from "vitest";
import { localDay, localDayRange } from "@/core/time";

describe("localDay", () => {
  it("reads a calendar date as the local day, across a DST change and west of UTC too", () => {
    expect(localDay("2026-12-01", "Europe/Istanbul")).toEqual({ start: new Date("2026-11-30T21:00:00.000Z"), end: new Date("2026-12-01T21:00:00.000Z") });
    expect(localDay("2026-03-29", "Europe/Berlin")).toEqual(localDayRange(new Date("2026-03-29T12:00:00.000Z"), "Europe/Berlin"));
    expect(localDay("2026-12-01", "America/New_York")!.start.toISOString()).toBe("2026-12-01T05:00:00.000Z");
  });

  it("refuses what is not a real date", () => {
    for (const bad of ["2026-02-30", "2026-13-01", "01.12.2026", "2026-12-1", "", "yesterday"]) expect(localDay(bad, "Europe/Istanbul"), bad).toBeNull();
  });
});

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
