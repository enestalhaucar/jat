import { ExtractedJob, type ExtractedJobInput } from "@/core/job/extracted";
import type { Blacklist, Profile } from "@/core/profile/schema";

/** Test fixtures for the rules engine: profiles/example values with a real employer and salaries. */

type ProfileOverrides = Partial<Omit<Profile, "roles" | "tech" | "experience" | "location" | "languages" | "thresholds">> & {
  roles?: Partial<Profile["roles"]>;
  tech?: Partial<Profile["tech"]>;
  experience?: Partial<Profile["experience"]>;
  location?: Partial<Profile["location"]>;
  languages?: Partial<Profile["languages"]>;
  thresholds?: Partial<Profile["thresholds"]>;
};

export function makeProfile(o: ProfileOverrides = {}): Profile {
  const base: Profile = {
    name: "Test Kişi",
    email: "test.jobs@example.com",
    email_aliases: [],
    phone: "+90 555 000 00 00",
    city: "İstanbul",
    linkedin: null,
    github: null,
    current_employer: "Şu Anki Şirket A.Ş.",
    roles: {
      primary: ["Backend Developer", "Backend Engineer"],
      secondary: ["Software Engineer", "Full Stack Developer", "Platform Engineer"],
      excluded: ["Manuel QA", "Teknik Destek", "Satış Mühendisi", "Proje Yöneticisi", "Stajyer"],
    },
    tech: { core: ["Java", "Spring Boot", "PostgreSQL"], familiar: ["Docker", "Kubernetes", "Kafka"] },
    experience: { years: 3, stretch_up: 2, stretch_down: 2 },
    location: { remote: "anywhere", onsite_countries: ["TR"], onsite_cities: [], relocation: false, timezone_max_offset: 4 },
    work_authorization: ["TR"],
    languages: { cv: "en", apply_in: ["tr", "en"] },
    cv: { mode: "as_is", max_pages: 2 },
    salary: { TRY: { net: 1, gross: 1 }, USD: { net: 1, gross: 1 }, EUR: { net: 1, gross: 1 } },
    sites: { linkedin: false, indeed: true, glassdoor: true, kariyer_net: true, company_ats: true },
    linkedin_easy_apply: { enabled: false, delay_minutes: [5, 12] },
    thresholds: { auto_apply: 70, review: 55 },
    limits: { daily_total: 15, per_site_per_day: { linkedin: 8, default: 10 }, per_company_per_day: 2, same_site_delay_minutes: [2, 6] },
  };
  return {
    ...base,
    ...o,
    roles: { ...base.roles, ...o.roles },
    tech: { ...base.tech, ...o.tech },
    experience: { ...base.experience, ...o.experience },
    location: { ...base.location, ...o.location },
    languages: { ...base.languages, ...o.languages },
    thresholds: { ...base.thresholds, ...o.thresholds },
  };
}

export function makeBlacklist(o: Partial<Blacklist> = {}): Blacklist {
  return { companies: [], jobs: [], keywords: ["staj", "intern", "komisyonlu", "ücretli eğitim"], ...o };
}

/** A posting that passes every filter for makeProfile(): onsite backend job in Istanbul. */
export function makeJob(o: ExtractedJobInput = {}): ExtractedJob {
  return ExtractedJob.parse({
    title: "Backend Developer",
    company: "Acme Teknoloji A.Ş.",
    location: "İstanbul, Türkiye",
    remote_type: "onsite",
    remote_allowed_regions: null,
    required_timezone: "none",
    required_years_min: 2,
    required_years_max: 4,
    seniority_label: "mid",
    languages_required: [],
    posting_language: "en",
    tech_stack: ["Java", "Spring Boot"],
    role_family: "backend",
    salary_info: null,
    apply_url: "https://boards.greenhouse.io/acme/jobs/123",
    ats: "greenhouse",
    closed: false,
    suspicious_signals: [],
    ...o,
  });
}

/** A remote variant of makeJob(). */
export function makeRemoteJob(o: ExtractedJobInput = {}): ExtractedJob {
  return makeJob({ location: "Remote", remote_type: "remote", remote_allowed_regions: ["GLOBAL"], ...o });
}
