import { describe, expect, it } from "vitest";
import { makeJob, makeProfile, makeRemoteJob } from "@/core/rules/testing";
import { ianaOffsetHours, offsetDistance, parseTimezone, requiredShift, timezoneFilter } from "@/core/rules/timezone";

const SUMMER = new Date("2026-07-01T12:00:00Z");
const WINTER = new Date("2026-01-15T12:00:00Z");

describe("parseTimezone", () => {
  it.each([
    ["PST", -8],
    ["PDT", -7],
    ["EST", -5],
    ["CET", 1],
    ["UTC", 0],
    ["UTC-8", -8],
    ["GMT+05:30", 5.5],
    ["+03:00", 3],
    ["utc +2", 2],
  ])("%s → %d", (tz, hours) => {
    expect(parseTimezone(tz, SUMMER)).toBe(hours);
  });

  it("season-dependent names follow DST", () => {
    expect(parseTimezone("PT", SUMMER)).toBe(-7);
    expect(parseTimezone("PT", WINTER)).toBe(-8);
    expect(parseTimezone("America/New_York", WINTER)).toBe(-5);
    expect(parseTimezone("Europe/London", SUMMER)).toBe(1);
  });

  it("unknown or ambiguous → null", () => {
    expect(parseTimezone("IST", SUMMER)).toBeNull();
    expect(parseTimezone("Mars/Olympus", SUMMER)).toBeNull();
    expect(parseTimezone("whenever", SUMMER)).toBeNull();
  });

  it("Istanbul is UTC+3 in every season", () => {
    expect(ianaOffsetHours("Europe/Istanbul", SUMMER)).toBe(3);
    expect(ianaOffsetHours("Europe/Istanbul", WINTER)).toBe(3);
  });
});

describe("offsetDistance / requiredShift", () => {
  it("measures around the clock", () => {
    expect(offsetDistance(-8, 3)).toBe(11);
    expect(offsetDistance(9, 3)).toBe(6);
    expect(offsetDistance(13, 3)).toBe(10);
    expect(offsetDistance(-11, 3)).toBe(10);
  });

  it("partial overlap shrinks the shift", () => {
    expect(requiredShift({ tz: "EST" }, WINTER)).toBe(8);
    expect(requiredShift({ tz: "EST", overlap_hours: 2 }, WINTER)).toBe(2);
    expect(requiredShift({ tz: "CET", overlap_hours: 4 }, WINTER)).toBe(0);
    expect(requiredShift({ utc_offset_hours: -8, tz: "CET" }, WINTER)).toBe(11);
  });
});

describe("timezoneFilter", () => {
  const profile = makeProfile(); // timezone_max_offset: 4

  it("RULES: PST working hours mandatory and timezone_max_offset exceeded → rejected", () => {
    expect(timezoneFilter(makeRemoteJob({ required_timezone: { tz: "PST" } }), profile, WINTER)).toMatchObject({
      result: "fail",
      code: "TIMEZONE_TOO_FAR",
    });
  });

  it("a timezone within the limit passes", () => {
    expect(timezoneFilter(makeRemoteJob({ required_timezone: { tz: "CET" } }), profile, WINTER).code).toBe("TIMEZONE_OK");
    expect(timezoneFilter(makeRemoteJob({ required_timezone: { utc_offset_hours: 7 } }), profile, WINTER).code).toBe(
      "TIMEZONE_OK",
    );
    expect(timezoneFilter(makeRemoteJob({ required_timezone: { tz: "EST", overlap_hours: 2 } }), profile, WINTER).code).toBe(
      "TIMEZONE_OK",
    );
  });

  it("a larger timezone_max_offset accepts PST", () => {
    const wide = makeProfile({ location: { timezone_max_offset: 12 } });
    expect(timezoneFilter(makeRemoteJob({ required_timezone: { tz: "PST" } }), wide, WINTER).code).toBe("TIMEZONE_OK");
  });

  it('"none" → no requirement', () => {
    expect(timezoneFilter(makeRemoteJob({ required_timezone: "none" }), profile, WINTER).code).toBe("TIMEZONE_NOT_REQUIRED");
  });

  it("onsite and hybrid jobs are not checked", () => {
    expect(timezoneFilter(makeJob({ required_timezone: null, remote_type: "onsite" }), profile, WINTER).code).toBe(
      "TIMEZONE_NOT_APPLICABLE",
    );
  });

  it("null on a remote job → TIMEZONE_UNKNOWN; an unparseable zone too", () => {
    expect(timezoneFilter(makeRemoteJob({ required_timezone: null }), profile, WINTER)).toMatchObject({
      result: "unknown",
      code: "TIMEZONE_UNKNOWN",
    });
    expect(timezoneFilter(makeRemoteJob({ required_timezone: { tz: "IST" } }), profile, WINTER).code).toBe("TIMEZONE_UNKNOWN");
  });
});
