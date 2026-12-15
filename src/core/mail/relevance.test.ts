import { describe, expect, it } from "vitest";
import { mailRelevance, type RelevanceTarget } from "@/core/mail/relevance";

const target = (company: string, o: Partial<RelevanceTarget> = {}): RelevanceTarget => ({
  company,
  title: "Backend Engineer",
  applyUrl: null,
  since: "2026-12-01T09:00:00.000Z",
  open: true,
  ats: [],
  ...o,
});

/** `from` is "Name <addr>" or an address; the domain is read from it. */
const judge = (from: string, subject: string | null, targets: RelevanceTarget[], receivedAt = "2026-12-10T09:00:00.000Z") =>
  mailRelevance({ from, fromDomain: /@([^>]+)>?$/.exec(from)?.[1] ?? null, subject, receivedAt }, targets);

const acme = target("Acme Teknoloji A.Ş.", { applyUrl: "https://boards.greenhouse.io/acme/jobs/1", ats: ["greenhouse"] });

describe("mail about a known application", () => {
  it.each([
    ["the company's own domain", "ik@acme.com.tr", "Merhaba Enes"],
    ["no subject", "jane@acme.com", null],
    ["a similar domain with a recruiting word", "hr@acmegroup.com", "Interview invitation"],
    ["ATS, company in the sender name", "Acme Recruiting <no-reply@us.greenhouse-mail.io>", "Thank you for applying"],
    ["ATS, company in the subject", "no-reply@greenhouse.io", "Your application to Acme"],
    ["ATS, tenant in the address", "acme@myworkday.com", "Update"],
    ["ATS, only the title", "no-reply@hire.lever.co", "Backend Engineer"],
    ["test platform that names the company", "Acme Hiring Team <support@hackerrank.com>", "You are invited to a coding test"],
    ["unknown sender that names the company", "noreply@calendly.com", "Interview with Acme: Enes"],
    ["verification code from the company", "no-reply@acme.com", "Your verification code"],
    ["a recruiter's private mailbox under the company's name", "Acme İK <acme.ik@gmail.com>", "Mülakat daveti"],
    ["LinkedIn confirmation", "LinkedIn <jobs-noreply@linkedin.com>", "Enes, your application was sent to Acme"],
    ["LinkedIn confirmation in Turkish", "LinkedIn <jobs-noreply@linkedin.com>", "Enes, başvurunuz Acme şirketine gönderildi"],
    ["Indeed confirmation, only the title", "Indeed Apply <indeedapply@indeed.com>", "Indeed Application: Backend Engineer"],
    ["Glassdoor confirmation", "noreply@glassdoor.com", "Your application for Backend Engineer at Acme"],
    ["employer's message through Indeed", "Acme <abc123@indeedemail.com>", "Backend Engineer"],
  ])("%s", (_label, from, subject) => {
    expect(judge(from, subject, [acme])).toBe("application");
  });

  it("the domain of the apply address counts when it differs from the name", () => {
    expect(judge("hr@itk-group.com", "Hello", [target("Initech", { applyUrl: "https://careers.itk-group.com/1" })])).toBe("application");
  });

  it("a finished application still takes late mail", () => {
    expect(judge("ik@acme.com", "Hello", [{ ...acme, open: false }])).toBe("application");
  });
});

describe("everything else in a personal inbox", () => {
  it.each([
    ["a friend", "Ayşe <ayse@gmail.com>", "Akşam yemeği"],
    ["a friend who mentions the company", "Ayşe <ayse@gmail.com>", "Acme başvurun nasıl geçti?"],
    ["bank", "bilgi@bank.com.tr", "Hesap özetiniz"],
    ["shop", "siparis@shop.com", "Siparişiniz yolda"],
    ["another company's interview", "hr@globex.com", "Interview invitation: Backend Engineer"],
    ["news that names the company", "news@techpaper.com", "Acme raises $10M"],
    ["a similar domain without a recruiting word", "hello@acmeville.com", "Our new menu"],
    ["LinkedIn job alert", "LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>", "Backend Engineer: Acme and 12 more jobs"],
    ["LinkedIn suggestion", "LinkedIn <jobs-listings@linkedin.com>", "Acme is hiring a Backend Engineer"],
    ["LinkedIn social mail", "LinkedIn <notifications-noreply@linkedin.com>", "Acme posted: We are growing"],
    ["LinkedIn digest that mentions applying", "LinkedIn <jobs-noreply@linkedin.com>", "New jobs similar to your application at Acme"],
    ["Indeed job alert", "Indeed <alert@indeed.com>", "30 new Backend Engineer jobs in İstanbul"],
    ["Indeed match", "Indeed <donotreply@match.indeed.com>", "Backend Engineer @ Acme"],
    ["Glassdoor digest", "Glassdoor <noreply@glassdoor.com>", "Backend Engineer at Acme. Apply now"],
    ["kariyer.net alert", "bilgi@kariyer.net", "Acme: 5 yeni iş ilanı"],
    ["kariyer.net newsletter", "bulten@kariyer.net", "Başvuru ipuçları: Acme"],
    ["an ATS no application uses", "no-reply@hire.lever.co", "Thank you"],
    ["a test platform that names nobody", "practice@hackerrank.com", "New challenge for you"],
    ["no sender", "", "Hello"],
  ])("%s", (_label, from, subject) => {
    expect(judge(from, subject, [acme])).toBeNull();
  });

  it("orders and statements of a company that is also an employer", () => {
    const shop = target("Trendyol");
    expect(judge("bilgi@trendyol.com", "Siparişin kargoya verildi", [shop])).toBeNull();
    expect(judge("no-reply@trendyol.com", "Your invoice", [shop])).toBeNull();
    expect(judge("newsletter@trendyol.com", "Merhaba", [shop])).toBeNull();
    expect(judge("ik@trendyol.com", "In order to continue: your application", [shop])).toBe("application");
    expect(judge("ik@trendyol.com", "Backend Engineer hakkında", [shop])).toBe("application");
  });

  it("without applications nothing is relevant", () => {
    expect(judge("no-reply@greenhouse.io", "Your application to Acme", [])).toBeNull();
  });
});

describe("time", () => {
  it("mail from before the application is not about it; an hour of clock difference is", () => {
    expect(judge("ik@acme.com", "Hello", [acme], "2026-12-01T07:59:00.000Z")).toBeNull();
    expect(judge("ik@acme.com", "Hello", [acme], "2026-12-01T08:01:00.000Z")).toBe("application");
  });

  it("each application is judged by its own date", () => {
    const later = target("Globex", { since: "2026-12-20T09:00:00.000Z" });
    expect(judge("hr@globex.com", "Interview", [acme, later])).toBeNull();
  });
});

describe("an ATS mail that names no company", () => {
  const from = "no-reply@us.greenhouse-mail.io";
  it("is kept only for an open application that went through that ATS", () => {
    expect(judge(from, "Thank you for your interest", [acme])).toBe("open_ats");
    expect(judge(from, "Thank you for your interest", [{ ...acme, open: false }])).toBeNull();
    expect(judge(from, "Thank you for your interest", [target("Acme", { ats: ["lever"] })])).toBeNull();
    expect(judge(from, "Thank you for your interest", [acme], "2026-11-20T09:00:00.000Z")).toBeNull();
  });

  it("is dropped when it is an alert", () => {
    expect(judge(from, "Job alert: 3 new jobs", [acme])).toBeNull();
  });
});
