import { describe, expect, it } from "vitest";
import { makeJob, makeProfile } from "@/core/rules/testing";
import { languageCode, postingLanguageFilter, requiredLanguagesFilter } from "@/core/rules/language";

describe("languageCode", () => {
  it.each([
    ["English", "en"],
    ["İngilizce", "en"],
    ["Türkçe", "tr"],
    ["TURKISH", "tr"],
    ["Deutsch", "de"],
    ["Klingon", "klingon"],
  ])("%s → %s", (name, code) => {
    expect(languageCode(name)).toBe(code);
  });
});

describe("postingLanguageFilter", () => {
  it("Turkish and English postings are accepted by default", () => {
    const profile = makeProfile();
    expect(postingLanguageFilter(makeJob({ posting_language: "tr" }), profile).code).toBe("LANGUAGE_OK");
    expect(postingLanguageFilter(makeJob({ posting_language: "English" }), profile).code).toBe("LANGUAGE_OK");
  });

  it("RULES: removing tr from apply_in skips Turkish postings", () => {
    const enOnly = makeProfile({ languages: { apply_in: ["en"] } });
    expect(postingLanguageFilter(makeJob({ posting_language: "tr" }), enOnly)).toMatchObject({
      result: "fail",
      code: "LANGUAGE_NOT_ALLOWED",
    });
    expect(postingLanguageFilter(makeJob({ posting_language: "en" }), enOnly).code).toBe("LANGUAGE_OK");
  });

  it("a posting written in another language is skipped", () => {
    expect(postingLanguageFilter(makeJob({ posting_language: "de" }), makeProfile()).code).toBe("LANGUAGE_NOT_ALLOWED");
  });

  it("null → LANGUAGE_UNKNOWN", () => {
    expect(postingLanguageFilter(makeJob({ posting_language: null }), makeProfile())).toMatchObject({
      result: "unknown",
      code: "LANGUAGE_UNKNOWN",
    });
  });
});

describe("requiredLanguagesFilter", () => {
  it('RULES: "fluent German required" → rejected', () => {
    expect(requiredLanguagesFilter(makeJob({ languages_required: ["English", "German"] }))).toMatchObject({
      result: "fail",
      code: "LANGUAGE_REQUIRED_OTHER",
      detail: "German",
    });
  });

  it("Turkish and English requirements pass; [] means none", () => {
    expect(requiredLanguagesFilter(makeJob({ languages_required: ["English", "Türkçe"] })).code).toBe("LANGUAGE_REQUIRED_OK");
    expect(requiredLanguagesFilter(makeJob({ languages_required: [] })).code).toBe("LANGUAGE_REQUIRED_OK");
  });

  it("null → LANGUAGE_REQUIREMENT_UNKNOWN", () => {
    expect(requiredLanguagesFilter(makeJob({ languages_required: null }))).toMatchObject({
      result: "unknown",
      code: "LANGUAGE_REQUIREMENT_UNKNOWN",
    });
  });
});
