import { describe, expect, it } from "vitest";
import { companySlug, newFolderPath } from "@/io/applications/folder";

describe("application folder name", () => {
  it("slugs are ASCII [a-z0-9-], at most 40 characters, never a path", () => {
    expect(companySlug("../../x Şirket A.Ş.")).toBe("x-sirket-a-s");
    expect(companySlug("İğdır Çözüm & Ağ")).toBe("igdir-cozum-ag");
    expect(companySlug("..")).toBe("company");
    expect(companySlug("株式会社")).toBe("company");
    expect(companySlug("a\0b\\c/d")).toBe("a-b-c-d");
    for (const name of ["x".repeat(90), `${"abc ".repeat(30)}`, "-".repeat(5) + "y".repeat(60)]) {
      expect(companySlug(name)).toMatch(/^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$/);
    }
  });

  it("uses the owner's local date", () => {
    // 22:30 UTC is already the next day in Istanbul
    expect(newFolderPath("enes", { id: 7, company: "Acme" }, new Date("2026-12-15T22:30:00Z"))).toBe("enes/applications/2026-12-16-acme-7");
  });
});
