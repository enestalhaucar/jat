import { readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";
import { PLACEHOLDERS, isPlaceholder, normalizeForPlaceholder } from "@/core/profile/placeholders";

const EXAMPLE = path.resolve("profiles/example");

function exampleFile(file: string): unknown {
  return parse(readFileSync(path.join(EXAMPLE, file), "utf8"));
}

function getAt(root: unknown, dotted: string): unknown {
  return dotted.split(".").reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], root);
}

describe("placeholders stay in sync with profiles/example", () => {
  it.each(PLACEHOLDERS.map((p) => [`${p.file} > ${p.path}`, p] as const))("%s holds a listed template value", (_, p) => {
    const value = getAt(exampleFile(p.file), p.path);
    expect(typeof value).toBe("string");
    expect(p.values.map(normalizeForPlaceholder)).toContain(normalizeForPlaceholder(value as string));
    expect(isPlaceholder(p.file, p.path, value)).toBe(true);
  });
});

describe("isPlaceholder", () => {
  it("ignores case, surrounding and repeated whitespace", () => {
    expect(isPlaceholder("profile.yaml", "name", "  ad   soyad ")).toBe(true);
    expect(isPlaceholder("profile.yaml", "current_employer", "ŞU ANKİ ŞİRKET A.Ş.")).toBe(true);
  });

  it("flags masked phone numbers but not real ones", () => {
    expect(isPlaceholder("profile.yaml", "phone", "+90 555 xxx xx xx")).toBe(true);
    expect(isPlaceholder("profile.yaml", "phone", "05xx")).toBe(true);
    expect(isPlaceholder("profile.yaml", "phone", "+90 532 000 11 22")).toBe(false);
    expect(isPlaceholder("profile.yaml", "phone", "+1 415 555 0100 ext 12")).toBe(false);
  });

  it("flags template email variants only", () => {
    expect(isPlaceholder("profile.yaml", "email", "adsoyad@gmail.com")).toBe(true);
    expect(isPlaceholder("profile.yaml", "email", "deniz.kaya@mail.test")).toBe(false);
  });

  it("is false for real values, unlisted paths and non-strings", () => {
    expect(isPlaceholder("profile.yaml", "name", "Deniz Kaya")).toBe(false);
    expect(isPlaceholder("profile.yaml", "city", "İstanbul")).toBe(false);
    expect(isPlaceholder("profile.yaml", "name", null)).toBe(false);
  });
});
