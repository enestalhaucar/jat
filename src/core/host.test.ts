import { describe, expect, it } from "vitest";
import { dashboardPort, isAllowedHost } from "@/core/host";

describe("isAllowedHost", () => {
  it.each(["127.0.0.1:3000", "localhost:3000", "LOCALHOST:3000", " 127.0.0.1:3000 "])("allows %s", (host) => {
    expect(isAllowedHost(host, 3000)).toBe(true);
  });

  it.each([
    ["evil.example", "foreign host"],
    ["evil.example:3000", "rebinding domain on the right port"],
    ["127.0.0.1", "missing port"],
    ["localhost", "missing port"],
    ["127.0.0.1:3001", "wrong port"],
    ["localhost:30000", "port prefix match"],
    ["127.0.0.1:3000.evil.example", "suffix attack"],
    ["0.0.0.0:3000", "wildcard address"],
    ["[::1]:3000", "ipv6 loopback (server binds 127.0.0.1 only)"],
    ["", "empty"],
  ])("rejects %s (%s)", (host) => {
    expect(isAllowedHost(host, "3000")).toBe(false);
  });

  it("rejects a missing header", () => {
    expect(isAllowedHost(null, 3000)).toBe(false);
    expect(isAllowedHost(undefined, 3000)).toBe(false);
  });
});

describe("dashboardPort", () => {
  it("defaults to 4317", () => {
    expect(dashboardPort({})).toBe("4317");
    expect(dashboardPort({ PORT: "" })).toBe("4317");
    expect(dashboardPort({ PORT: "abc" })).toBe("4317");
  });
  it("uses PORT", () => {
    expect(dashboardPort({ PORT: "3001" })).toBe("3001");
  });
});
