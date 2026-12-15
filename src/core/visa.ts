import type { ExtractedJob } from "@/core/job/extracted";
import type { Answers, Profile } from "@/core/profile/schema";
import { countryFromName, locationCountries } from "@/core/rules/location";
import { regionCountries } from "@/core/rules/regions";

/**
 * "Do you need visa sponsorship?" (RULES §7). The answer depends on where the job is: no in a country
 * of `work_authorization`, else what the owner said. An unclear country is an unknown question.
 */

export interface VisaAnswer {
  /** ISO-2, or null when the posting does not name exactly one country. */
  country: string | null;
  /** null: unknown question, ask the owner. */
  requires_sponsorship: boolean | null;
}

type Place = Partial<Pick<ExtractedJob, "location" | "remote_allowed_regions">>;

/** Countries the job may be in: its location, else (a remote job) the only places it hires from. */
function jobCountries(job: Place): string[] {
  const places = locationCountries(job.location);
  if (places.length > 0) return places;
  const regions = (job.remote_allowed_regions ?? []).map((r) => regionCountries(r, countryFromName));
  return regions.some((r) => r === null) ? [] : [...new Set(regions.flatMap((r) => r ?? []))];
}

export function visaAnswer(
  job: Place,
  profile: Pick<Profile, "work_authorization">,
  answers: Pick<Answers, "requires_visa_sponsorship">,
): VisaAnswer {
  const countries = jobCountries(job);
  const authorized = countries.filter((c) => profile.work_authorization.includes(c)).length;
  return {
    country: countries.length === 1 ? countries[0]! : null,
    requires_sponsorship:
      countries.length === 0 ? null : authorized === countries.length ? false : authorized === 0 ? answers.requires_visa_sponsorship : null,
  };
}
