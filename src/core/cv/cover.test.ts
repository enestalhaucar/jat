import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { COVER_MAX_WORDS, checkCover, turkishLetterRatio } from "@/core/cv/cover";

const MASTER = readFileSync(path.resolve("profiles/example/cv/main.tex"), "utf8");
const ALLOW = ["Acme Payments", "Backend Engineer"];

const GOOD = `Dear Hiring Manager,

I am a backend developer with 3 years of experience building **REST APIs** in Java and Spring Boot on PostgreSQL.
At Northwind Logistics I designed PostgreSQL schemas that cut the p95 latency of the tracking API from 900 ms to 250 ms,
and I introduced Kafka consumers for shipment status events.

I would like to bring this experience to the Backend Engineer role at Acme Payments.

Best regards,
Deniz Arslan
`;

describe("checkCover", () => {
  it("a letter built from master facts passes when the company and title are allowed", () => {
    const r = checkCover(GOOD, MASTER, { allow: ALLOW });
    expect(r).toMatchObject({ ok: true, errors: [], warnings: [], problems: [] });
    expect(r.words).toBeGreaterThan(50);
    expect(r.words).toBeLessThanOrEqual(COVER_MAX_WORDS);
  });

  it("without allow, the company and title are new names", () => {
    expect(checkCover(GOOD, MASTER).errors).toEqual([
      { token: "Backend Engineer", kind: "name" },
      { token: "Acme Payments", kind: "name" },
    ]);
  });

  it('"5 years Kubernetes" is a fabrication', () => {
    const r = checkCover(GOOD.replace("Best regards", "I also have 5 years Kubernetes experience.\n\nBest regards"), MASTER, { allow: ALLOW });
    expect(r.ok).toBe(false);
    expect(r.errors).toEqual([
      { token: "Kubernetes", kind: "tech" },
      { token: "5", kind: "number" },
    ]);
  });

  it("allow covers verbatim occurrences only: a tech term in the title is fine there, not elsewhere", () => {
    const cover = "I am applying for the Kubernetes Platform Engineer role at Acme Payments.\n\nI have used Kubernetes for years.";
    const r = checkCover(cover, MASTER, { allow: ["Acme Payments", "Kubernetes Platform Engineer"] });
    expect(r.errors).toEqual([{ token: "Kubernetes", kind: "tech" }]);
    const ok = checkCover("I am applying for the Kubernetes Platform Engineer role at Acme Payments.", MASTER, {
      allow: ["Acme Payments", "Kubernetes Platform Engineer"],
    });
    expect(ok.errors).toEqual([]);
  });

  it("more than 200 words is COVER_TOO_LONG", () => {
    const sentence = "I built REST APIs in Java and Spring Boot for a shipment tracking platform. ";
    const r = checkCover(sentence.repeat(16), MASTER);
    expect(r.words).toBeGreaterThan(COVER_MAX_WORDS);
    expect(r.ok).toBe(false);
    expect(r.errors).toEqual([]);
    expect(r.problems.map((p) => p.code)).toEqual(["COVER_TOO_LONG"]);
  });

  it("exactly 200 words is fine", () => {
    const words = Array.from({ length: COVER_MAX_WORDS }, () => "java").join(" ");
    expect(checkCover(words, MASTER)).toMatchObject({ ok: true, words: COVER_MAX_WORDS });
  });

  it("a Turkish letter is COVER_NOT_ENGLISH", () => {
    const tr = `Merhaba,

Java ve Spring Boot ile üç yıllık backend geliştirme deneyimim var. Northwind Logistics şirketinde PostgreSQL şemaları tasarladım.
Bu pozisyon için başvurmak istiyorum.

Saygılarımla,
Deniz Arslan`;
    const r = checkCover(tr, MASTER);
    expect(r.ok).toBe(false);
    expect(r.problems.map((p) => p.code)).toContain("COVER_NOT_ENGLISH");
  });

  it("a Turkish name in an English letter is still English", () => {
    const r = checkCover(`${GOOD}\nP.S. My referee is Ayşe Yılmaz.`, MASTER, { allow: [...ALLOW, "Ayşe Yılmaz"] });
    expect(r.problems).toEqual([]);
  });

  it("turkishLetterRatio", () => {
    expect(turkishLetterRatio("")).toBe(0);
    expect(turkishLetterRatio("plain english")).toBe(0);
    expect(turkishLetterRatio("şş")).toBe(1);
  });
});

describe("checkCover against the text of a PDF", () => {
  /** Lines as unpdf returns them: a ligature, hyphenated line ends, a wrapped name, accents. */
  const pdfLines = [
    "Ayşe Kaya – Backend Developer",
    "Contoso Retail, İstanbul, 2021 – Present",
    "• Built AI-",
    "assisted search and micro\u2010",
    "services in Java and Spring",
    "Boot, with an eﬃcient Post-",
    "greSQL schema used by 40 stores",
  ];
  const check = (text: string, allow: string[] = []) => checkCover(text, { pdfLines }, { allow }).errors.map((e) => `${e.kind} ${e.token}`);

  it("what the PDF says passes, also across line ends", () => {
    expect(check("I am Ayşe Kaya. At Contoso Retail in Istanbul I built AI-assisted search and microservices in Java.")).toEqual([]);
    expect(check("I build micro-services with Spring Boot and PostgreSQL for 40 stores. I know AI well.")).toEqual([]);
  });

  it("what it does not say is a fabrication", () => {
    expect(check("I built AI-assisted search with Kubernetes for 400 stores at Redwood Systems.")).toEqual([
      "tech Kubernetes",
      "number 400",
      "name Redwood Systems",
    ]);
  });

  it("the posting's company may have accents", () => {
    expect(check("I would like to join Çınar Yazılım.", ["Çınar Yazılım"])).toEqual([]);
    expect(checkCover("I build services in Java, çünkü işim bu ve çok güzel görünüyor.", { pdfLines }).problems).toMatchObject([{ code: "COVER_NOT_ENGLISH" }]);
  });
});
