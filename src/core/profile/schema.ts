import { z } from "zod";

/**
 * Shape of the three profile files (docs/RULES.md §2, profiles/example/*).
 *
 * These schemas check TYPES and SHAPE only. Template values ("Ad Soyad", 0 salaries, …) are valid
 * here on purpose: "required and not a placeholder" is the preflight's job (RULES §2.1, P4).
 * Objects are strict so a typo such as `salary.USD.nett` is rejected instead of silently ignored;
 * answers.yaml additionally accepts extra scalar answers (it is a hand-grown answer bank).
 */

const count = z.number().int().nonnegative();
const amount = z.number().nonnegative();
const strings = z.array(z.string());
/** ISO 3166-1 alpha-2, upper case ("TR", "DE"). */
const countryCode = z.string().regex(/^[A-Z]{2}$/, "Expected a 2-letter upper-case country code");
/** Optional free text: may be absent, empty, or an empty YAML value (null). */
const optionalText = z.string().nullable().optional();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isEmailAddress(value: string): boolean {
  return EMAIL_RE.test(value);
}

export const SITE_KEYS = ["linkedin", "indeed", "glassdoor", "kariyer_net", "company_ats"] as const;
export const CURRENCIES = ["TRY", "USD", "EUR"] as const;
export const APPLY_LANGUAGES = ["tr", "en"] as const;
export const REMOTE_MODES = ["anywhere", "none"] as const;
export const CV_MODES = ["as_is", "tailored"] as const;

/** Which CV goes out (RULES §6.0): the owner's own file unchanged, or cv/main.tex rewritten per job. */
export const CvSettings = z.strictObject({
  mode: z.enum(CV_MODES).default("as_is"),
  /** More pages than this are refused, in both modes. */
  max_pages: z.number().int().min(1).max(3).default(2),
});
export type CvSettings = z.output<typeof CvSettings>;
export const DEFAULT_CV_SETTINGS: CvSettings = { mode: "as_is", max_pages: 2 };

/**
 * LinkedIn "Easy Apply" (RULES §4): off until the owner has read the risk and switches it on. Not
 * under `linkedin`, which is the address of the owner's LinkedIn page.
 */
export const LinkedinEasyApply = z.strictObject({
  enabled: z.boolean().default(false),
  /** [min, max] minutes between two applications on LinkedIn, instead of limits.same_site_delay_minutes. */
  delay_minutes: z.tuple([amount, amount]).default([5, 12]),
});
export type LinkedinEasyApply = z.output<typeof LinkedinEasyApply>;

/** Net and gross for one currency. TRY is monthly, USD and EUR yearly (RULES §7). */
export const SalaryAmount = z.strictObject({ net: amount, gross: amount });

export const Profile = z.strictObject({
  name: z.string(),
  /** The application address (RULES §12): used in forms, answers arrive there. */
  email: z.string(),
  /** The owner's other addresses that an account on a job site may use (RULES §4, §12). */
  email_aliases: z.array(z.string().regex(EMAIL_RE, "Expected an e-mail address")).default([]),
  phone: z.string(),
  city: z.string(),
  linkedin: optionalText,
  github: optionalText,
  /** Employer name, or the literal "none" when not employed (RULES §2.1). */
  current_employer: z.string(),
  roles: z.strictObject({
    primary: strings,
    secondary: strings.default([]),
    excluded: strings.default([]),
  }),
  tech: z.strictObject({
    core: strings,
    familiar: strings.default([]),
  }),
  experience: z.strictObject({
    years: amount,
    stretch_up: count.default(2),
    stretch_down: count.default(2),
  }),
  location: z.strictObject({
    remote: z.enum(REMOTE_MODES),
    onsite_countries: z.array(countryCode),
    onsite_cities: strings.default([]),
    relocation: z.boolean(),
    /** Hours; limits mandatory working hours of remote jobs. */
    timezone_max_offset: z.number().min(0).max(24),
  }),
  work_authorization: z.array(countryCode),
  languages: z.strictObject({
    cv: z.literal("en"),
    apply_in: z.array(z.enum(APPLY_LANGUAGES)),
  }),
  /** Profiles from before this key existed get the defaults. */
  cv: CvSettings.default(DEFAULT_CV_SETTINGS),
  salary: z.strictObject({
    TRY: SalaryAmount,
    USD: SalaryAmount,
    EUR: SalaryAmount,
  }),
  sites: z.strictObject({
    linkedin: z.boolean(),
    indeed: z.boolean(),
    glassdoor: z.boolean(),
    kariyer_net: z.boolean(),
    company_ats: z.boolean(),
  }),
  /** Profiles from before this key existed: off. */
  linkedin_easy_apply: LinkedinEasyApply.default({ enabled: false, delay_minutes: [5, 12] }),
  thresholds: z.strictObject({
    auto_apply: z.number().int().min(0).max(100),
    review: z.number().int().min(0).max(100),
  }),
  limits: z.strictObject({
    daily_total: count,
    /** `default` applies to every site without its own key. */
    per_site_per_day: z.object({ linkedin: count, default: count }).catchall(count),
    per_company_per_day: count,
    /** [min, max] minutes between two applications on the same site. */
    same_site_delay_minutes: z.tuple([amount, amount]),
  }),
});

export const CustomAnswer = z.strictObject({
  question: z.string(),
  answer: z.string(),
});

export const Answers = z
  .object({
    notice_period: z.string(),
    military_service: z.string(),
    driving_license: optionalText,
    willing_to_relocate: z.boolean(),
    requires_visa_sponsorship: z.boolean(),
    earliest_start_date: z.string(),
    demographics: z
      .strictObject({
        gender: optionalText,
        ethnicity: optionalText,
        disability: optionalText,
      })
      .optional(),
    custom: z.array(CustomAnswer).default([]),
  })
  .catchall(z.union([z.string(), z.number(), z.boolean(), z.null()]));

export const BlacklistedJob = z.strictObject({
  url: z.string().min(1),
  reason: z.string().optional(),
});

export const Blacklist = z.strictObject({
  companies: strings.default([]),
  jobs: z.array(BlacklistedJob).default([]),
  keywords: strings.default([]),
});

export type Profile = z.output<typeof Profile>;
export type SalaryAmount = z.output<typeof SalaryAmount>;
export type Answers = z.output<typeof Answers>;
export type CustomAnswer = z.output<typeof CustomAnswer>;
export type Blacklist = z.output<typeof Blacklist>;
export type BlacklistedJob = z.output<typeof BlacklistedJob>;

export const PROFILE_SCHEMAS = { profile: Profile, answers: Answers, blacklist: Blacklist } as const;
export type ProfileFileKind = keyof typeof PROFILE_SCHEMAS;

export interface ProfileData {
  profile: Profile;
  answers: Answers;
  blacklist: Blacklist;
}

export interface SchemaIssue {
  /** Dotted path inside the file, e.g. "salary.USD.net"; "" for the document root. */
  path: string;
  message: string;
}

/** Turns zod issues into path-precise lines such as `salary.USD.net: Expected number, received string`. */
export function formatIssues(error: z.ZodError): SchemaIssue[] {
  return error.issues.map((issue) => ({ path: issue.path.map(String).join("."), message: issueMessage(issue) }));
}

function issueMessage(issue: z.core.$ZodIssue): string {
  if (issue.code === "invalid_type" && /received undefined$/.test(issue.message)) return "Required";
  return issue.message.replace(/^Invalid input: e/, "E");
}
