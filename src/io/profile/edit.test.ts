import { describe, expect, it } from "vitest";
import { parseDocument } from "yaml";
import {
  addJob,
  addToStringList,
  foldText,
  normalizeQuestion,
  parseCliValue,
  parsePath,
  removeFromStringList,
  removeJob,
  upsertCustomAnswer,
} from "@/io/profile/edit";

describe("parsePath", () => {
  it("splits dotted paths and turns digits into indexes", () => {
    expect(parsePath("salary.USD.net")).toEqual(["salary", "USD", "net"]);
    expect(parsePath("limits.same_site_delay_minutes.0")).toEqual(["limits", "same_site_delay_minutes", 0]);
  });

  it.each(["", "a..b", ".a", "a.", "a/b", "__proto__", "a.constructor", "a b"])("rejects %j", (p) => {
    expect(() => parsePath(p)).toThrow(expect.objectContaining({ code: "INVALID_PATH" }) as unknown as Error);
  });
});

describe("parseCliValue", () => {
  it.each([
    ["50000", 50000],
    ["true", true],
    ["null", null],
    ['["tr","en"]', ["tr", "en"]],
    ['"5"', "5"],
    ["Acme A.Ş.", "Acme A.Ş."],
    ["0123", "0123"],
  ])("%s → %j", (raw, value) => {
    expect(parseCliValue(raw)).toEqual(value);
  });
});

describe("text folding", () => {
  it("ignores case, Turkish i forms, diacritics and spacing", () => {
    expect(foldText(" İSTANBUL ")).toBe(foldText("istanbul"));
    expect(foldText("Intern")).toBe("intern");
    expect(foldText("Ücretli   Eğitim")).toBe("ucretli egitim");
  });

  it("normalizes questions by trailing punctuation and quotes", () => {
    expect(normalizeQuestion("Do you have a passport?")).toBe(normalizeQuestion("  do you have a PASSPORT "));
    expect(normalizeQuestion('"Notice period:"')).toBe("notice period");
  });
});

describe("list edits", () => {
  it("adds and removes strings idempotently", () => {
    const doc = parseDocument("keywords: [staj]\n");
    expect(addToStringList(doc, "keywords", "STAJ")).toBe("exists");
    expect(addToStringList(doc, "keywords", "intern")).toBe("added");
    expect(removeFromStringList(doc, "keywords", "Intern")).toBe("removed");
    expect(removeFromStringList(doc, "keywords", "intern")).toBe("absent");
    expect(doc.toJS()).toEqual({ keywords: ["staj"] });
  });

  it("creates a missing or empty list", () => {
    const doc = parseDocument("companies:\n");
    expect(addToStringList(doc, "companies", "Acme")).toBe("added");
    expect(addToStringList(doc, "keywords", "x")).toBe("added");
    expect(doc.toJS()).toEqual({ companies: ["Acme"], keywords: ["x"] });
  });

  it("stores jobs as {url, reason} and dedupes by url", () => {
    const doc = parseDocument("jobs: []\n");
    expect(addJob(doc, "https://j.test/1", "red")).toBe("added");
    expect(addJob(doc, "https://j.test/1", "manual")).toBe("exists");
    expect(doc.toJS()).toEqual({ jobs: [{ url: "https://j.test/1", reason: "red" }] });
    expect(removeJob(doc, "https://j.test/1")).toBe("removed");
    expect(removeJob(doc, "https://j.test/1")).toBe("absent");
  });

  it("upserts custom answers by normalized question", () => {
    const doc = parseDocument("custom: []\n");
    expect(upsertCustomAnswer(doc, "Expected salary?", "50k")).toBe("added");
    expect(upsertCustomAnswer(doc, "expected  salary", "50k")).toBe("unchanged");
    expect(upsertCustomAnswer(doc, "EXPECTED SALARY?", "60k")).toBe("updated");
    expect(upsertCustomAnswer(doc, "Start date?", "May")).toBe("added");
    expect(doc.toJS()).toEqual({
      custom: [
        { question: "Expected salary?", answer: "60k" },
        { question: "Start date?", answer: "May" },
      ],
    });
  });

  it("refuses to treat a non-list value as a list", () => {
    const doc = parseDocument("companies: acme\n");
    expect(() => addToStringList(doc, "companies", "x")).toThrow(expect.objectContaining({ code: "VALIDATION_FAILED" }) as unknown as Error);
  });
});
