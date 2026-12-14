import type { Profile } from "@/core/profile/schema";

/**
 * Salary selection for application forms (RULES §7). Pure: the profile and the form's request are
 * passed in. The caller queues the application when the result is `SALARY_CURRENCY_UNSUPPORTED`.
 */

export type SalaryBasis = "net" | "gross";
export type SalaryPeriod = "monthly" | "yearly";
type StoredCurrency = "TRY" | "USD" | "EUR";

export interface SalaryRequest {
  /** Currency stated by the job or form; wins over `country`. */
  currency: string | null;
  /** ISO 3166-1 alpha-2 country of the job, or "EU". Used only without a currency. */
  country?: string | null;
  basis?: SalaryBasis | null;
  period?: SalaryPeriod | null;
  /** The form wants a range instead of a single figure. */
  range?: boolean;
}

export type SalaryChoice =
  | { ok: true; currency: StoredCurrency; basis: SalaryBasis; period: SalaryPeriod; amount: number }
  | {
      ok: true;
      currency: StoredCurrency;
      basis: SalaryBasis;
      period: SalaryPeriod;
      amount: number;
      min: number;
      max: number;
    }
  | { ok: false; code: "SALARY_CURRENCY_UNSUPPORTED" };

/** EU and EEA member states (euro-zone or not: the profile only holds TRY, USD and EUR). */
const EUROPE = new Set([
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV",
  "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE", "IS", "LI", "NO", "EU",
]);

const RANGE_UPPER_FACTOR = 1.15;

function currencyFromCountry(country: string | null | undefined): string {
  const c = country?.trim().toUpperCase();
  if (!c) return "USD";
  if (c === "TR") return "TRY";
  if (c === "US") return "USD";
  if (EUROPE.has(c)) return "EUR";
  return "USD";
}

function isStored(currency: string): currency is StoredCurrency {
  return currency === "TRY" || currency === "USD" || currency === "EUR";
}

export function chooseSalary(profile: Pick<Profile, "salary">, request: SalaryRequest): SalaryChoice {
  const explicit = request.currency?.trim().toUpperCase();
  const currency = explicit ? explicit : currencyFromCountry(request.country);
  if (!isStored(currency)) return { ok: false, code: "SALARY_CURRENCY_UNSUPPORTED" };

  const basis: SalaryBasis = request.basis ?? (currency === "TRY" ? "net" : "gross");
  const storedPeriod: SalaryPeriod = currency === "TRY" ? "monthly" : "yearly";
  const period: SalaryPeriod = request.period ?? storedPeriod;

  let value = profile.salary[currency][basis];
  if (storedPeriod === "monthly" && period === "yearly") value *= 12;
  else if (storedPeriod === "yearly" && period === "monthly") value /= 12;
  const amount = Math.round(value);

  if (request.range) {
    return { ok: true, currency, basis, period, amount, min: amount, max: Math.round(amount * RANGE_UPPER_FACTOR) };
  }
  return { ok: true, currency, basis, period, amount };
}
