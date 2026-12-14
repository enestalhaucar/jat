import { describe, expect, it } from "vitest";
import { foldText as profileFoldText } from "@/io/profile/edit";
import { containsPhrase, foldText, matchKey } from "@/core/text";

describe("foldText", () => {
  it.each([
    ["İSTANBUL ", "istanbul"],
    ["Istanbul", "istanbul"],
    ["ıspanak", "ispanak"],
    ["Şirket Ğüçö", "sirket guco"],
    ["  Çok   boşluk ", "cok bosluk"],
  ])("%s → %s", (input, expected) => {
    expect(foldText(input)).toBe(expected);
  });

  it("is identical to the P3 fold used for blacklist de-duplication", () => {
    for (const s of ["İstanbul", "INTERN", "Ücretli Eğitim", "Şu Anki Şirket A.Ş.", "ıIİi"]) {
      expect(foldText(s)).toBe(profileFoldText(s));
    }
  });
});

describe("matchKey", () => {
  it("turns punctuation into word breaks and keeps + and #", () => {
    expect(matchKey("Back-End Developer (Java)")).toBe("back end developer java");
    expect(matchKey("C++ / C#")).toBe("c++ c#");
  });
});

describe("containsPhrase", () => {
  it("matches whole words only", () => {
    expect(containsPhrase("Java Intern", "intern")).toBe(true);
    expect(containsPhrase("International team, internal tools", "intern")).toBe(false);
  });

  it("is Turkish-aware", () => {
    expect(containsPhrase("ÜCRETLİ EĞİTİM programı", "ücretli eğitim")).toBe(true);
    expect(containsPhrase("Staj Programı", "STAJ")).toBe(true);
  });

  it("supports a trailing * as a word prefix", () => {
    expect(containsPhrase("Stajyer Yazılımcı", "staj*")).toBe(true);
    expect(containsPhrase("Yaz Stajı", "staj*")).toBe(true);
    expect(containsPhrase("Kurumsal yazılım", "staj*")).toBe(false);
    expect(containsPhrase("Stajyer Yazılımcı", "staj")).toBe(false);
  });

  it("never matches an empty phrase", () => {
    expect(containsPhrase("anything", "  ")).toBe(false);
    expect(containsPhrase("anything", "*")).toBe(false);
  });
});
