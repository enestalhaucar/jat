/**
 * Reason codes and the three-valued filter result of the rules engine (plan §1.5).
 *
 * Every filter returns `{ filter, result, code }`; pass results carry a code too, so the stored
 * `filters_json` explains every decision. The dashboard shows REASON_CODE_LABELS (Turkish).
 */

export const FILTER_RESULTS = ["pass", "fail", "unknown"] as const;
export type FilterResultValue = (typeof FILTER_RESULTS)[number];

export const FILTER_NAMES = [
  "suspicious",
  "closed",
  "company",
  "job",
  "keyword",
  "role",
  "tech",
  "seniority",
  "location",
  "timezone",
  "posting_language",
  "required_languages",
] as const;
export type FilterName = (typeof FILTER_NAMES)[number];

export const REASON_CODES = [
  // suspicious / closed (RULES §1.4, §10)
  "NOT_SUSPICIOUS",
  "SUSPICIOUS",
  "SUSPICIOUS_UNKNOWN",
  "OPEN",
  "CLOSED",
  "CLOSED_UNKNOWN",
  // blacklists (RULES §5)
  "COMPANY_OK",
  "CURRENT_EMPLOYER",
  "COMPANY_BLACKLISTED",
  "COMPANY_UNKNOWN",
  "JOB_OK",
  "JOB_BLACKLISTED",
  "KEYWORD_OK",
  "KEYWORD_BLACKLISTED",
  "KEYWORD_UNKNOWN",
  // role and tech (RULES §3.1)
  "ROLE_PRIMARY",
  "ROLE_SECONDARY",
  "ROLE_EXCLUDED",
  "ROLE_UNMATCHED",
  "ROLE_UNKNOWN",
  "TECH_OVERLAP",
  "TECH_NO_OVERLAP",
  "TECH_UNKNOWN",
  // seniority (RULES §3.2)
  "SENIORITY_IN_RANGE",
  "SENIORITY_ABOVE_RANGE",
  "SENIORITY_BELOW_RANGE",
  "INTERN",
  "SENIORITY_UNKNOWN",
  // location (RULES §3.3)
  "REMOTE_OK",
  "REMOTE_NOT_ACCEPTED",
  "REMOTE_REGION_NO_AUTH",
  "REMOTE_REGION_UNKNOWN",
  "ONSITE_OK",
  "ONSITE_RELOCATION",
  "ONSITE_CITY_NOT_ALLOWED",
  "ONSITE_ABROAD",
  "LOCATION_UNKNOWN",
  "WORK_TYPE_UNKNOWN",
  // timezone (RULES §3.3)
  "TIMEZONE_OK",
  "TIMEZONE_NOT_REQUIRED",
  "TIMEZONE_NOT_APPLICABLE",
  "TIMEZONE_TOO_FAR",
  "TIMEZONE_UNKNOWN",
  // language (RULES §3.4)
  "LANGUAGE_OK",
  "LANGUAGE_NOT_ALLOWED",
  "LANGUAGE_UNKNOWN",
  "LANGUAGE_REQUIRED_OK",
  "LANGUAGE_REQUIRED_OTHER",
  "LANGUAGE_REQUIREMENT_UNKNOWN",
  // score (RULES §3.6)
  "SCORE_AUTO",
  "SCORE_REVIEW",
  "SCORE_BELOW_REVIEW",
  "SCORE_MISSING",
  "SCORE_INVALID",
] as const;
export type ReasonCode = (typeof REASON_CODES)[number];

export interface FilterResult {
  filter: FilterName;
  result: FilterResultValue;
  code: ReasonCode;
  /** Short English hint for logs and the dashboard tooltip (e.g. the matched keyword). */
  detail?: string;
}

export function pass(filter: FilterName, code: ReasonCode, detail?: string): FilterResult {
  return detail === undefined ? { filter, result: "pass", code } : { filter, result: "pass", code, detail };
}

export function fail(filter: FilterName, code: ReasonCode, detail?: string): FilterResult {
  return detail === undefined ? { filter, result: "fail", code } : { filter, result: "fail", code, detail };
}

export function unknown(filter: FilterName, code: ReasonCode, detail?: string): FilterResult {
  return detail === undefined ? { filter, result: "unknown", code } : { filter, result: "unknown", code, detail };
}

/** Turkish dashboard text for every code (exhaustive: a new code without a label fails typecheck). */
export const REASON_CODE_LABELS: Record<ReasonCode, string> = {
  NOT_SUSPICIOUS: "şüpheli işaret yok",
  SUSPICIOUS: "şüpheli ilan",
  SUSPICIOUS_UNKNOWN: "şüpheli işaretleri belirlenemedi",
  OPEN: "ilan açık",
  CLOSED: "ilan kapanmış",
  CLOSED_UNKNOWN: "ilanın açık olup olmadığı belirlenemedi",
  COMPANY_OK: "şirket kara listede değil",
  CURRENT_EMPLOYER: "şu an çalışılan şirket",
  COMPANY_BLACKLISTED: "şirket kara listede",
  COMPANY_UNKNOWN: "şirket adı belirlenemedi",
  JOB_OK: "ilan kara listede değil",
  JOB_BLACKLISTED: "ilan kara listede",
  KEYWORD_OK: "kara listedeki anahtar kelime yok",
  KEYWORD_BLACKLISTED: "kara listedeki anahtar kelime geçiyor",
  KEYWORD_UNKNOWN: "başlık ve ilan metni yok, anahtar kelime kontrol edilemedi",
  ROLE_PRIMARY: "öncelikli hedef rol",
  ROLE_SECONDARY: "kabul edilen rol",
  ROLE_EXCLUDED: "hariç tutulan rol",
  ROLE_UNMATCHED: "rol hedef rollerle eşleşmedi",
  ROLE_UNKNOWN: "rol belirlenemedi",
  TECH_OVERLAP: "teknoloji örtüşüyor",
  TECH_NO_OVERLAP: "teknoloji yığını hiç örtüşmüyor",
  TECH_UNKNOWN: "teknoloji yığını belirlenemedi",
  SENIORITY_IN_RANGE: "kıdem aralıkta",
  SENIORITY_ABOVE_RANGE: "istenen deneyim fazla",
  SENIORITY_BELOW_RANGE: "ilan kıdemin çok altında",
  INTERN: "staj ilanı",
  SENIORITY_UNKNOWN: "kıdem belirlenemedi",
  REMOTE_OK: "remote, çalışma izni uygun",
  REMOTE_NOT_ACCEPTED: "profil remote kabul etmiyor",
  REMOTE_REGION_NO_AUTH: "remote bölgede çalışma izni yok",
  REMOTE_REGION_UNKNOWN: "remote bölge kısıtı belirlenemedi",
  ONSITE_OK: "ofis/hibrit lokasyonu uygun",
  ONSITE_RELOCATION: "yurt dışı ofis, taşınma açık",
  ONSITE_CITY_NOT_ALLOWED: "şehir listede yok",
  ONSITE_ABROAD: "yurt dışında ofis, taşınma kapalı",
  LOCATION_UNKNOWN: "lokasyon belirlenemedi",
  WORK_TYPE_UNKNOWN: "çalışma şekli belirlenemedi",
  TIMEZONE_OK: "mesai saati uygun",
  TIMEZONE_NOT_REQUIRED: "mesai saati zorunluluğu yok",
  TIMEZONE_NOT_APPLICABLE: "ofis/hibrit işte mesai saati kontrolü gerekmez",
  TIMEZONE_TOO_FAR: "zorunlu mesai saati çok uzak",
  TIMEZONE_UNKNOWN: "mesai saati zorunluluğu belirlenemedi",
  LANGUAGE_OK: "ilan dili uygun",
  LANGUAGE_NOT_ALLOWED: "ilan dili başvuru dillerinde değil",
  LANGUAGE_UNKNOWN: "ilan dili belirlenemedi",
  LANGUAGE_REQUIRED_OK: "zorunlu dil uygun",
  LANGUAGE_REQUIRED_OTHER: "Türkçe/İngilizce dışında dil zorunlu",
  LANGUAGE_REQUIREMENT_UNKNOWN: "zorunlu diller belirlenemedi",
  SCORE_AUTO: "puan otomatik başvuru eşiğinde",
  SCORE_REVIEW: "puan inceleme aralığında",
  SCORE_BELOW_REVIEW: "puan inceleme eşiğinin altında",
  SCORE_MISSING: "puan yok",
  SCORE_INVALID: "puan geçersiz",
};
