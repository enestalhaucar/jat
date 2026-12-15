import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkCvFabrication, compareSegments, defaultTechTerms, parseTechTerms } from "@/core/cv/fabrication";

const MASTER = readFileSync(path.resolve("profiles/example/cv/main.tex"), "utf8");

/** Replaces `from` with `to` in the master and fails loudly when `from` is not there. */
function edit(tex: string, from: string, to: string): string {
  if (!tex.includes(from)) throw new Error(`fixture text not found: ${from}`);
  return tex.replace(from, to);
}

const errorsOf = (tailored: string) => checkCvFabrication(tailored, MASTER).errors;

describe("checkCvFabrication: allowed changes pass cleanly", () => {
  it("the master against itself", () => {
    expect(checkCvFabrication(MASTER, MASTER)).toEqual({ ok: true, errors: [], warnings: [] });
  });

  it("reordered bullets, removed bullets and sections, rewritten summary, tighter spacing", () => {
    let t = MASTER;
    // swap two bullets
    const a = "\\resumeItem{Introduced Kafka consumers for shipment status events, replacing a polling job that ran every minute}";
    const b = "\\resumeItem{Built and maintained REST APIs in Java 17 and Spring Boot for a shipment tracking platform used by 40 partner companies}";
    t = edit(t, a, "@@A@@");
    t = edit(t, b, a);
    t = edit(t, "@@A@@", b);
    // drop a bullet and the whole Projects section
    t = edit(t, "\\resumeItem{Fixed production bugs reported by the support team and documented the fixes in the team wiki}", "");
    t = t.replace(/%-----------PROJECTS-----------[^]*?%-----------EDUCATION-----------/, "%-----------EDUCATION-----------");
    // summary rewritten from master facts only
    t = edit(
      t,
      "Backend developer with 3 years of experience building REST APIs and event-driven services in Java and\nSpring Boot on PostgreSQL. Comfortable with Docker and Kafka in production.",
      "Backend developer focused on event-driven services: 3 years of Java and Spring Boot, Kafka consumers in production, PostgreSQL schemas and Docker.",
    );
    // fitting on one page
    t = t.replaceAll("\\vspace{-7pt}", "\\vspace{-9pt}").replace("\\begin{document}", "\\begin{document}\n\\vspace{-12pt}");
    expect(checkCvFabrication(t, MASTER)).toEqual({ ok: true, errors: [], warnings: [] });
  });

  it("emphasis, reordered skills and number words of master numbers are fine", () => {
    let t = edit(MASTER, "\\textbf{Tools}{: PostgreSQL, Docker, Kafka, Git, Maven, GitHub Actions, Linux}", "\\textbf{Tools}{: Kafka, Docker, PostgreSQL, Linux, Git}");
    t = edit(t, "with 3 years of experience", "with three years of experience");
    t = edit(t, "event-driven services", "\\textbf{event-driven} services");
    expect(checkCvFabrication(t, MASTER)).toEqual({ ok: true, errors: [], warnings: [] });
  });
});

describe("checkCvFabrication: new facts are errors", () => {
  it("a technology the master does not mention", () => {
    expect(MASTER).not.toMatch(/kubernetes/i);
    const t = edit(MASTER, "Docker, Kafka, Git", "Docker, Kubernetes, Kafka, Git");
    expect(errorsOf(t)).toEqual([{ token: "Kubernetes", kind: "tech" }]);
  });

  it("multiword and case-insensitive tech terms; aliases of a master term are allowed", () => {
    expect(errorsOf(edit(MASTER, "Spring MVC and Hibernate", "Spring MVC, Spring Security and Hibernate"))).toEqual([
      { token: "Spring Security", kind: "tech" },
    ]);
    expect(errorsOf(edit(MASTER, "Docker, Kafka, Git", "Docker, kubernetes, Kafka, Git"))).toEqual([{ token: "kubernetes", kind: "tech" }]);
    expect(errorsOf(edit(MASTER, "Designed PostgreSQL schemas", "Designed Postgres schemas"))).toEqual([]);
    expect(errorsOf(edit(MASTER, "Docker, Kafka, Git", "Docker, Kafka, K8s, Git"))).toEqual([{ token: "K8s", kind: "tech" }]);
  });

  it("a new metric, percentage, year or number word", () => {
    const bullet = (text: string) =>
      edit(MASTER, "\\resumeItem{Introduced Kafka", `\\resumeItem{${text}}\n        \\resumeItem{Introduced Kafka`);
    expect(errorsOf(bullet("Scaled the tracking platform to 10M users"))).toEqual([{ token: "10M", kind: "number" }]);
    expect(errorsOf(bullet("Raised test coverage to 95\\%"))).toEqual([{ token: "95%", kind: "number" }]);
    expect(errorsOf(bullet("Containerized five services with Docker"))).toEqual([{ token: "five", kind: "number" }]);
    expect(errorsOf(bullet("Moved the tracking API to Java 21"))).toEqual([{ token: "21", kind: "number" }]);
    expect(errorsOf(bullet("Served millions of shipment events"))).toEqual([{ token: "millions", kind: "number" }]);
    expect(errorsOf(edit(MASTER, "{Jan 2024 -- Feb 2025}", "{Jan 2022 -- Feb 2025}"))).toEqual([{ token: "2022", kind: "number" }]);
    // a master number with a new suffix is new; the bare master number is not
    expect(errorsOf(bullet("Worked with 40\\% of partner companies"))).toEqual([{ token: "40%", kind: "number" }]);
    expect(errorsOf(bullet("Onboarded 80 partner companies"))).toEqual([]);
  });

  it("a new company, school or title", () => {
    expect(errorsOf(edit(MASTER, "{Bluefin Software}", "{Goldman Sachs}"))).toEqual([{ token: "Goldman Sachs", kind: "name" }]);
    expect(errorsOf(edit(MASTER, "{Junior Backend Developer}", "{Senior Backend Developer}"))).toEqual([
      { token: "Senior Backend Developer", kind: "name" },
    ]);
    expect(errorsOf(edit(MASTER, "{Anatolia Technical University}", "{Bosphorus University}"))).toEqual([
      { token: "Bosphorus University", kind: "name" },
    ]);
    expect(errorsOf(edit(MASTER, "{Bachelor of Science in Computer Engineering}", "{Master of Science in Computer Engineering}"))).toEqual([
      { token: "Master of Science", kind: "name" },
    ]);
  });

  it("names inside sentences: Capitalized sequences and internal capitals", () => {
    const bullet = (text: string) =>
      edit(MASTER, "\\resumeItem{Introduced Kafka", `\\resumeItem{${text}}\n        \\resumeItem{Introduced Kafka`);
    expect(errorsOf(bullet("Integrated the tracking API with Acme Freight Systems for partner companies"))).toEqual([
      { token: "Acme Freight Systems", kind: "name" },
    ]);
    expect(errorsOf(bullet("Integrated payments through PayPal for partner companies"))).toEqual([{ token: "PayPal", kind: "name" }]);
    expect(errorsOf(bullet("Partnered with NASA on tracking"))).toEqual([{ token: "NASA", kind: "name" }]);
    // a new name at the start of a bullet still counts when it is a sequence after the first word
    expect(errorsOf(bullet("Led Acme Freight integration"))).toEqual([{ token: "Acme Freight", kind: "name" }]);
  });

  it("other new Capitalized words are warnings, sentence-initial words are ignored", () => {
    const t = edit(
      MASTER,
      "\\resumeItem{Introduced Kafka",
      "\\resumeItem{Spearheaded the move of the tracking API for the Ankara office}\n        \\resumeItem{Introduced Kafka",
    );
    expect(checkCvFabrication(t, MASTER)).toEqual({ ok: true, errors: [], warnings: [{ token: "Ankara", kind: "capitalized" }] });
  });

  it("reports each token once", () => {
    const t = edit(MASTER, "Docker, Kafka, Git", "Docker, Kubernetes, Kafka, Git, Kubernetes");
    expect(errorsOf(t)).toEqual([{ token: "Kubernetes", kind: "tech" }]);
  });

  it("comments, URLs and the preamble never count", () => {
    let t = edit(MASTER, "\\begin{document}", "\\begin{document}\n% Kubernetes 10M Goldman Sachs");
    t = edit(t, "\\href{https://github.com/example}{\\underline{github.com/example}}", "\\href{https://github.com/example2}{\\underline{github.com/example2}}");
    t = edit(t, "\\usepackage{tabularx}", "\\usepackage{tabularx}\n\\usepackage{xcolor} % Kubernetes 2099");
    expect(checkCvFabrication(t, MASTER)).toEqual({ ok: true, errors: [], warnings: [] });
  });
});

describe("tech terms", () => {
  it("the curated list loads with ~300 terms and the expected matchers", () => {
    const terms = defaultTechTerms();
    expect(terms.length).toBeGreaterThanOrEqual(280);
    const labels = terms.map((t) => t.label);
    for (const label of ["Kubernetes", "Spring Boot", "C++", "C#", ".NET", "Node.js", "PostgreSQL"]) expect(labels).toContain(label);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("whole words, aliases and case-sensitive homographs", () => {
    const terms = parseTechTerms("# comment\nJava\nC#\n=Go | Golang\n=REST | RESTful\n");
    expect(terms.map((t) => t.label)).toEqual(["Java", "C#", "Go", "REST"]);
    const check = (tailored: string, master: string) => compareSegments([tailored], [master], { terms }).errors.filter((e) => e.kind === "tech");
    expect(check("JavaScript developer", "nothing")).toEqual([]);
    expect(check("worked with C# daily", "nothing")).toEqual([{ token: "C#", kind: "tech" }]);
    expect(check("services in Golang", "services in Go")).toEqual([]);
    expect(check("the rest of the team", "nothing")).toEqual([]);
    expect(check("built REST services", "nothing")).toEqual([{ token: "REST", kind: "tech" }]);
  });
});
