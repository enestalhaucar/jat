import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { proxy } from "@/proxy";

const get = (path: string, host = "127.0.0.1:4317") => proxy(new NextRequest(`http://127.0.0.1:4317${path}`, { headers: { host } }));

describe("proxy headers", () => {
  it.each(["/", "/queue", "/applications/7", "/inbox?tab=tumu", "/settings", "/dev/upload-test", "/api/filesystem"])("%s cannot be framed", (path) => {
    const { headers } = get(path);
    expect(headers.get("x-frame-options")).toBe("DENY");
    expect(headers.get("content-security-policy")).toBe("frame-ancestors 'none'");
    expect(headers.get("referrer-policy")).toBe("same-origin");
    expect(headers.get("x-content-type-options")).toBe("nosniff");
    expect(headers.get("cross-origin-resource-policy")).toBe("same-origin");
  });

  it("/api/files can be framed by the dashboard itself (CV preview), by nobody else", () => {
    const { headers } = get("/api/files?app=1&file=cv.pdf");
    expect(headers.get("x-frame-options")).toBe("SAMEORIGIN");
    expect(headers.get("content-security-policy")).toBe("frame-ancestors 'self'");
    expect(headers.get("cross-origin-resource-policy")).toBe("same-origin");
  });

  it("a foreign Host is still refused, and that answer cannot be framed either", () => {
    const res = get("/queue", "evil.test");
    expect(res.status).toBe(403);
    expect(res.headers.get("x-frame-options")).toBe("DENY");
  });
});
