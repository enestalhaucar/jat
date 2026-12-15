import { describe, expect, it } from "vitest";
import { acceptsMail, type ApplicationForMatch, checkMatch, CLEAR_MARGIN, type MailForMatch, matchMail, splitDomain } from "@/core/mail/prematch";
import { APPLICATION_STATUSES } from "@/core/status-values";

const app = (applicationId: number, company: string, title = "Backend Engineer", extra: Partial<ApplicationForMatch> = {}) => ({
  applicationId,
  company,
  title,
  createdAt: "2026-12-01T09:00:00.000Z",
  ...extra,
});
const mail = (m: Partial<MailForMatch>): MailForMatch => ({
  from: null,
  fromDomain: null,
  subject: null,
  text: null,
  receivedAt: "2026-12-10T09:00:00.000Z",
  ...m,
});

describe("acceptsMail", () => {
  const accepted = (submitAttempted: boolean) =>
    APPLICATION_STATUSES.filter((status) => acceptsMail({ status, statusReason: null, submitAttempted }));

  it("covers submitted applications and uncertain submits", () => {
    expect(accepted(false)).toEqual(["applying", "applied", "seen", "interview", "silent"]);
    expect(acceptsMail({ status: "blocked", statusReason: "UNCERTAIN_SUBMIT", submitAttempted: false })).toBe(true);
    expect(acceptsMail({ status: "blocked", statusReason: "LOGIN_REQUIRED", submitAttempted: false })).toBe(false);
  });

  it("covers every application whose submit was pressed, whatever happened to it since", () => {
    expect(accepted(true)).toEqual(APPLICATION_STATUSES);
  });
});

describe("splitDomain", () => {
  it("finds the company label under one- and two-part suffixes", () => {
    expect(splitDomain("mail.acme.com")).toEqual({ label: "acme", registrable: "acme.com", sub: ["mail"] });
    expect(splitDomain("ik.acme.com.tr")).toEqual({ label: "acme", registrable: "acme.com.tr", sub: ["ik"] });
    expect(splitDomain("acme.co")).toMatchObject({ label: "acme" });
    expect(splitDomain("localhost")).toBeNull();
  });
});

describe("matchMail", () => {
  it("matches the company's own domain, Turkish names included", () => {
    const apps = [app(1, "Şişecam Teknoloji A.Ş."), app(2, "Globex")];
    const [first, ...rest] = matchMail(mail({ from: "ik@sisecam.com.tr", fromDomain: "sisecam.com.tr", subject: "Başvurunuz" }), apps);
    expect(first).toEqual({ applicationId: 1, company: "Şişecam Teknoloji A.Ş.", title: "Backend Engineer", score: 50, why: ["sender_domain"] });
    expect(rest).toEqual([]);
  });

  it("does not take an ATS domain for the company; the name in the mail decides", () => {
    const m = mail({
      from: "Acme Recruiting <no-reply@us.greenhouse-mail.io>",
      fromDomain: "us.greenhouse-mail.io",
      subject: "Thank you for applying to Acme",
      text: "We received your application for Backend Engineer.",
    });
    const found = matchMail(m, [app(1, "Greenhouse"), app(2, "Acme, Inc.")]);
    expect(found.map((c) => c.applicationId)).toEqual([2]);
    expect(found[0]!.why).toEqual(["company_in_subject", "title_in_text"]);
  });

  it("reads the company from an ATS local part or subdomain", () => {
    const apps = [app(1, "Acme")];
    expect(matchMail(mail({ from: "acme@myworkday.com", fromDomain: "myworkday.com" }), apps)[0]!.why).toEqual(["sender_tenant"]);
    expect(matchMail(mail({ from: "x@acme.teamtailor-mail.com", fromDomain: "acme.teamtailor-mail.com" }), apps)[0]!.why).toEqual([
      "sender_tenant",
    ]);
  });

  it("uses the apply URL when the domain differs from the name", () => {
    const apps = [app(1, "Initech", "Backend Engineer", { applyUrl: "https://careers.itk-group.com/1" })];
    expect(matchMail(mail({ from: "hr@itk-group.com", fromDomain: "itk-group.com" }), apps)[0]!.why).toEqual(["apply_url_domain"]);
  });

  it("the title tells two openings of one company apart", () => {
    const apps = [app(1, "Acme", "Data Engineer"), app(2, "Acme", "Sr. Backend Developer (Hybrid)"), app(3, "Acme", "Product Designer")];
    const found = matchMail(mail({ fromDomain: "acme.com", from: "hr@acme.com", subject: "Interview: Senior Backend Developer" }), apps);
    expect(found[0]).toMatchObject({ applicationId: 2, why: ["sender_domain", "title_in_subject"] });
    expect(found).toHaveLength(3);
    expect(found[0]!.score).toBeGreaterThan(found[1]!.score);
  });

  it("whole words only: Arc is not in 'search'", () => {
    expect(matchMail(mail({ subject: "Your job search", text: "research" }), [app(1, "Arc")])).toEqual([]);
  });

  it("ranks an application made after the mail lower", () => {
    const apps = [app(1, "Acme"), app(2, "Acme", "Backend Engineer", { submittedAt: "2026-12-12T09:00:00.000Z" })];
    const found = matchMail(mail({ from: "a@acme.com", fromDomain: "acme.com" }), apps);
    expect(found.map((c) => c.applicationId)).toEqual([1, 2]);
    expect(found[1]!.why).toContain("older_than_application");
  });

  it("returns at most 3, newest first on equal scores", () => {
    const apps = [1, 2, 3, 4].map((n) => app(n, "Acme", "Backend Engineer", { submittedAt: `2026-12-0${n}T09:00:00.000Z` }));
    expect(matchMail(mail({ from: "a@acme.com", fromDomain: "acme.com" }), apps).map((c) => c.applicationId)).toEqual([4, 3, 2]);
  });

  it("nothing known → no candidate", () => {
    expect(matchMail(mail({ from: "news@shop.test", fromDomain: "shop.test", subject: "Sale", text: "Buy" }), [app(1, "Acme")])).toEqual([]);
    expect(matchMail(mail({}), [app(1, "Acme")])).toEqual([]);
  });
});

describe("checkMatch: may a confident pick move the application?", () => {
  const acmeMail = (subject: string, text = "") => mail({ from: "hr@acme.com", fromDomain: "acme.com", subject, text });

  it("one clear candidate", () => {
    expect(checkMatch(acmeMail("Your application"), [app(1, "Acme"), app(2, "Globex")], 1)).toBeNull();
  });

  it("not a candidate: nothing in the mail points at the application", () => {
    const m = mail({ from: "hr@unrelated.test", fromDomain: "unrelated.test", subject: "Update", text: "We decided not to move forward." });
    expect(checkMatch(m, [app(1, "Acme")], 1)).toBe("NOT_CANDIDATE");
    expect(checkMatch(acmeMail("Your application"), [app(1, "Acme"), app(2, "Globex")], 2)).toBe("NOT_CANDIDATE");
    expect(checkMatch(acmeMail("Your application"), [app(1, "Acme")], 99)).toBe("NOT_CANDIDATE");
  });

  it("the mail is older than the application", () => {
    const late = app(1, "Acme", "Backend Engineer", { submittedAt: "2026-12-12T09:00:00.000Z" });
    expect(checkMatch(acmeMail("Acme: Backend Engineer"), [late], 1)).toBe("OLDER_THAN_APPLICATION");
  });

  it.each([
    ["only the title", { from: "x@other.test", fromDomain: "other.test", subject: "Backend Engineer" }],
    ["the name in the text", { from: "x@other.test", fromDomain: "other.test", text: "Acme and 40 others are hiring" }],
    ["the name in the text and half the title", { from: "x@other.test", fromDomain: "other.test", subject: "Backend news", text: "Acme is hiring" }],
    ["a similar domain", { from: "x@acmeville.test", fromDomain: "acmeville.test", subject: "Hello" }],
  ])("weak: %s", (_label, m) => {
    expect(matchMail(mail(m), [app(1, "Acme")])).toHaveLength(1);
    expect(checkMatch(mail(m), [app(1, "Acme")], 1)).toBe("WEAK_MATCH");
  });

  it("an ATS mail that names company and title in its text is enough", () => {
    const m = mail({ from: "no-reply@greenhouse.io", fromDomain: "greenhouse.io", subject: "Thank you", text: "Acme received your application for Backend Engineer." });
    expect(checkMatch(m, [app(1, "Acme")], 1)).toBeNull();
  });

  it("two openings of one company: the title must tell them apart by CLEAR_MARGIN", () => {
    const apps = [app(1, "Acme", "Backend Engineer"), app(2, "Acme", "Data Analyst")];
    expect(checkMatch(acmeMail("Your application"), apps, 1)).toBe("AMBIGUOUS");
    expect(checkMatch(acmeMail("Your application"), apps, 2)).toBe("AMBIGUOUS");
    // the smallest title sign is worth exactly the margin
    expect(CLEAR_MARGIN).toBe(10);
    const named = acmeMail("Your application", "about the Backend Engineer role");
    expect(checkMatch(named, apps, 1)).toBeNull();
    expect(checkMatch(named, apps, 2)).toBe("AMBIGUOUS");
  });

  it("a gap below the margin is not clear: domain by name (50) against domain by apply URL (45)", () => {
    const apps = [app(1, "Acme"), app(2, "Initech", "Backend Engineer", { applyUrl: "https://jobs.acme.com/2" })];
    expect(checkMatch(acmeMail("Hello"), apps, 1)).toBe("AMBIGUOUS");
  });

  it("the cap at 100 does not hide a margin", () => {
    const apps = [app(1, "Acme", "Backend Developer"), app(2, "Acme", "Backend Engineer")];
    const m = acmeMail("Acme: Backend Developer");
    expect(checkMatch(m, apps, 1)).toBeNull();
    expect(checkMatch(m, apps, 2)).toBe("AMBIGUOUS");
  });

  describe("a job board's receipt that names only the position", () => {
    const sent = app(1, "Acme", "Flutter Developer", { submittedAt: "2026-12-15T12:52:58.000Z" });
    const receipt = (at: string, over: Partial<MailForMatch> = {}) =>
      mail({ from: "Indeed Apply <indeedapply@indeed.com>", fromDomain: "indeed.com", subject: "Indeed Application: Flutter Developer", receivedAt: at, ...over });

    it("belongs to the application sent at that moment, even seconds before it was recorded", () => {
      expect(checkMatch(receipt("2026-12-15T12:52:41.000Z"), [sent], 1, { receipt: true })).toBeNull();
      const older = app(2, "Globex", "Flutter Developer", { submittedAt: "2026-12-10T09:00:00.000Z" });
      expect(checkMatch(receipt("2026-12-15T12:53:10.000Z"), [sent, older], 1, { receipt: true })).toBeNull();
      expect(checkMatch(receipt("2026-12-15T12:53:10.000Z"), [sent, older], 2, { receipt: true })).toBe("WEAK_MATCH");
    });

    it("stays weak when it is not a receipt: a rejection says nothing by its timing", () => {
      expect(checkMatch(receipt("2026-12-15T12:53:10.000Z"), [sent], 1)).toBe("WEAK_MATCH");
    });

    it("stays weak an hour later, from another sender, or without the full title", () => {
      expect(checkMatch(receipt("2026-12-15T13:55:00.000Z"), [sent], 1, { receipt: true })).toBe("WEAK_MATCH");
      expect(checkMatch(receipt("2026-12-15T12:53:10.000Z", { from: "x@other.test", fromDomain: "other.test" }), [sent], 1, { receipt: true })).toBe("WEAK_MATCH");
    });

    it("two same-title applications within minutes are ambiguous", () => {
      const twin = app(3, "Initech", "Flutter Developer", { submittedAt: "2026-12-15T12:50:00.000Z" });
      expect(checkMatch(receipt("2026-12-15T12:53:10.000Z"), [sent, twin], 1, { receipt: true })).toBe("AMBIGUOUS");
    });
  });

  it("looks past the candidates that are shown", () => {
    const apps = [1, 2, 3, 4].map((n) => app(n, "Acme", "Backend Engineer", { submittedAt: `2026-12-0${n}T09:00:00.000Z` }));
    expect(checkMatch(acmeMail("Hello"), apps, 1)).toBe("AMBIGUOUS");
  });
});
