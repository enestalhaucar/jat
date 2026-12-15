import { describe, expect, it } from "vitest";
import { acceptsMail, type ApplicationForMatch, type MailForMatch, matchMail, splitDomain } from "@/core/mail/prematch";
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
