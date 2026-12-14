import type { ExtractedJob } from "@/core/job/extracted";
import type { Profile } from "@/core/profile/schema";
import { matchKey } from "@/core/text";
import { fail, type FilterResult, pass, unknown } from "./codes";

/**
 * Language (RULES §3.4): the posting must be written in a language listed in
 * `languages.apply_in` (tr/en), and must not make any other language mandatory.
 */

/** Names and codes (matchKey form) → ISO 639-1. Anything not here is kept as written. */
const LANGUAGES: Record<string, string> = {
  en: "en", eng: "en", english: "en", ingilizce: "en", "en us": "en", "en gb": "en",
  tr: "tr", tur: "tr", turkish: "tr", turkce: "tr", "tr tr": "tr",
  de: "de", ger: "de", deu: "de", german: "de", deutsch: "de", almanca: "de",
  fr: "fr", french: "fr", francais: "fr", fransizca: "fr",
  es: "es", spanish: "es", espanol: "es", ispanyolca: "es",
  nl: "nl", dutch: "nl", nederlands: "nl", flemish: "nl", hollandaca: "nl",
  it: "it", italian: "it", italiano: "it", italyanca: "it",
  pt: "pt", portuguese: "pt", portugues: "pt", portekizce: "pt",
  pl: "pl", polish: "pl", polski: "pl", lehce: "pl",
  ru: "ru", russian: "ru", rusca: "ru",
  ar: "ar", arabic: "ar", arapca: "ar",
  sv: "sv", swedish: "sv", isvecce: "sv",
  da: "da", danish: "da",
  no: "no", norwegian: "no",
  fi: "fi", finnish: "fi",
  ja: "ja", japanese: "ja", japonca: "ja",
  zh: "zh", chinese: "zh", mandarin: "zh", cince: "zh",
};

/** "English" → "en", "Türkçe" → "tr", "fluent German" stays "fluent german" (→ not tr/en). */
export function languageCode(name: string): string {
  const key = matchKey(name);
  return LANGUAGES[key] ?? key;
}

export function postingLanguageFilter(job: Pick<ExtractedJob, "posting_language">, profile: Profile): FilterResult {
  if (job.posting_language === null || job.posting_language.trim() === "") {
    return unknown("posting_language", "LANGUAGE_UNKNOWN");
  }
  const code = languageCode(job.posting_language);
  return (profile.languages.apply_in as readonly string[]).includes(code)
    ? pass("posting_language", "LANGUAGE_OK", code)
    : fail("posting_language", "LANGUAGE_NOT_ALLOWED", code);
}

const SPOKEN = new Set(["tr", "en"]);

export function requiredLanguagesFilter(job: Pick<ExtractedJob, "languages_required">): FilterResult {
  if (job.languages_required === null) return unknown("required_languages", "LANGUAGE_REQUIREMENT_UNKNOWN");
  const others = job.languages_required
    .filter((l) => l.trim() !== "")
    .filter((l) => !SPOKEN.has(languageCode(l)));
  return others.length === 0
    ? pass("required_languages", "LANGUAGE_REQUIRED_OK")
    : fail("required_languages", "LANGUAGE_REQUIRED_OTHER", others.join(", "));
}
