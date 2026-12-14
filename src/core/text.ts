/**
 * Turkish-aware text folding shared by the rules engine.
 *
 * `foldText` is a copy of the pure function in src/io/profile/edit.ts (P3). core/ must not import
 * io/, so the function lives here too; both must stay identical so a blacklist entry that P3
 * de-duplicates is matched the same way here.
 */

/**
 * Case, diacritic and whitespace insensitive key: "İSTANBUL " = "istanbul", "Şirket" = "sirket",
 * "Intern" = "intern" (Turkish dotted/dotless i folded to i before lower-casing, so the result
 * does not depend on the locale).
 */
export function foldText(s: string): string {
  return s
    .normalize("NFKC")
    .replace(/[İIı]/g, "i")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * foldText plus punctuation removed: every character that is not a letter, a digit, "+" or "#"
 * becomes a word break. "Back-End Developer (Java)" → "back end developer java", "C++" → "c++".
 */
export function matchKey(s: string): string {
  return foldText(s)
    .replace(/[^\p{L}\p{N}+#]+/gu, " ")
    .trim();
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Whole-word phrase match on matchKey forms: "intern" matches "Java Intern" but not
 * "International". A phrase ending in "*" matches as a word prefix ("staj*" matches "Stajyer",
 * "Yaz Stajı"), for Turkish suffixes.
 */
export function containsPhrase(text: string, phrase: string): boolean {
  const prefix = phrase.trim().endsWith("*");
  const needle = matchKey(prefix ? phrase.trim().slice(0, -1) : phrase);
  if (needle === "") return false;
  const haystack = matchKey(text);
  if (!prefix) return ` ${haystack} `.includes(` ${needle} `);
  return new RegExp(`(^| )${escapeRegExp(needle)}`, "u").test(haystack);
}
