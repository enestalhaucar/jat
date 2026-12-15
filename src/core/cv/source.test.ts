import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MIN_COVERAGE, compareWithSource } from "@/core/cv/source";

/** Real unpdf output for profiles/example/cv/main.tex (an invented person), with the usual line wraps. */
const LINES = `Deniz Arslan
Istanbul, Turkey | +90 500 000 00 00 | deniz.arslan@example.com | linkedin.com/in/example | github.com/example
Summary
Backend developer with 3 years of experience building REST APIs and event-driven services in Java and Spring Boot on
PostgreSQL. Comfortable with Docker and Kafka in production.
Experience
Backend Developer Mar 2025 – Present
Northwind Logistics Istanbul, Turkey
• Built and maintained REST APIs in Java 17 and Spring Boot for a shipment tracking platform used by 40 partner
companies
• Designed PostgreSQL schemas and indexes, cutting the p95 latency of the tracking API from 900 ms to 250 ms
• Introduced Kafka consumers for shipment status events, replacing a polling job that ran every minute
• Containerized four services with Docker and added integration tests with JUnit and Testcontainers
Junior Backend Developer Jan 2024 – Feb 2025
Bluefin Software Istanbul, Turkey
• Developed invoicing features for a B2B web application with Spring MVC and Hibernate
• Wrote database migrations with Flyway and raised unit test coverage of the billing module to 80%
• Fixed production bugs reported by the support team and documented the fixes in the team wiki
Projects
Parcel Rate Service | Java, Spring Boot, PostgreSQL, Docker 2023
• Open-source service that compares parcel shipping rates through a single REST endpoint
• Added caching of carrier responses and a GitHub Actions pipeline that runs the test suite
Education
Anatolia Technical University Istanbul, Turkey
Bachelor of Science in Computer Engineering Sep 2019 – Jun 2023
Technical Skills
Languages: Java, SQL, Bash
Frameworks: Spring Boot, Spring Data JPA, Hibernate, JUnit, Testcontainers
Tools: PostgreSQL, Docker, Kafka, Git, Maven, GitHub Actions, Linux
Languages (spoken): Turkish (native), English (professional)`.split("\n");
const LINKS = ["mailto:deniz.arslan@example.com", "https://www.linkedin.com/in/example", "https://github.com/example"];
const TEX = readFileSync(path.resolve("profiles/example/cv/main.tex"), "utf8");

const compare = (tex: string, lines = LINES, links = LINKS) => compareWithSource(tex, { lines, links });
const found = (tex: string, lines?: string[], links?: string[]) => compare(tex, lines, links).errors.map((e) => `${e.kind} ${e.token}`);

describe("compareWithSource", () => {
  it("a faithful transcription has no findings", () => {
    expect(compare(TEX)).toEqual({ errors: [], warnings: [], dropped: [], coverage: 1 });
  });

  it("reports what the PDF does not say: numbers, years, technologies, employers", () => {
    const tex = TEX.replace("80\\%", "90\\%")
      .replace("Jan 2024", "Jan 2022")
      .replace("Docker, Kafka, Git", "Docker, Kubernetes, Kafka, Git")
      .replace("{Bluefin Software}", "{Redwood Systems}");
    expect(found(tex).sort()).toEqual(["name Redwood Systems", "number 2022", "number 90%", "tech Kubernetes"]);
  });

  it("finds what was left over from the example CV", () => {
    const own = ["Ayşe Kaya", "Mobile Developer", "Contoso Retail 2021 – 2024", "Kotlin, Android", "Built apps for stores", "ayse.kaya@mail.test"];
    const errors = found(TEX, own, []);
    expect(errors).toEqual(expect.arrayContaining(["name Deniz Arslan", "name Northwind Logistics", "tech Java", "link deniz.arslan@example.com"]));
    expect(compare(TEX, own, []).coverage).toBeLessThan(MIN_COVERAGE);
  });

  it("checks e-mail addresses and links, visible or only clickable", () => {
    expect(found(TEX.replaceAll("deniz.arslan@", "deniz.aslan@"))).toEqual(["link deniz.aslan@example.com"]);
    const hidden = TEX.replace("{\\underline{github.com/example}}", "{GitHub}").replace("https://github.com/example", "https://github.com/deniz\\_a");
    expect(found(hidden)).toEqual(["link github.com/deniz_a"]);
    expect(compare(hidden, LINES, [...LINKS, "https://www.github.com/deniz_a/"]).errors).toEqual([]);
  });

  it("lists what was left out of the .tex, as information", () => {
    const tex = TEX.replace(/\\resumeItem\{Wrote database migrations.*\n/, "");
    expect(compare(tex).errors).toEqual([]);
    expect(compare(tex).dropped).toEqual([{ token: "Flyway", kind: "tech" }, { token: "80%", kind: "number" }]);
  });

  it("is not confused by ligatures, accents, split percents and hyphenated line ends", () => {
    const lines = LINES.map((l) => l.replace("80%", "80 %").replace("Bluefin", "Blueﬁn").replace("Istanbul", "İstanbul"));
    const at = lines.findIndex((l) => l.startsWith("• Introduced"));
    lines.splice(at, 1, "• Introduced Kafka consumers for shipment status events, replacing a pol-", "ling job that ran every minute");
    // What a browser's "save as PDF" does: U+2010 at line ends, letter-spaced headings.
    lines.splice(lines.indexOf("Education"), 1, "E D U C A T I O N");
    const degree = lines.findIndex((l) => l.startsWith("Bachelor"));
    lines.splice(degree, 1, "Bachelor of Science in Computer Engineer\u2010", "ing", "Sep 2019 – Jun 2023");
    expect(compare(TEX, lines)).toEqual({ errors: [], warnings: [], dropped: [], coverage: 0.99 }); // the heading's letters
  });

  it("KNOWN LIMIT: facts of the PDF put together wrongly pass", () => {
    const swapped = TEX.replace("{Northwind Logistics}", "{TMP}").replace("{Bluefin Software}", "{Northwind Logistics}").replace("{TMP}", "{Bluefin Software}");
    expect(compare(swapped).errors).toEqual([]);
  });
});
