import { describe, expect, it } from "vitest";
import { makeJob, makeProfile } from "@/core/rules/testing";
import { roleFilter, roleKey, techFilter, techKey } from "@/core/rules/role";

describe("roleKey", () => {
  it("treats developer/engineer/geliştirici/mühendis as one word", () => {
    expect(roleKey("Back-End Geliştirici")).toBe("backend dev");
    expect(roleKey("Yazılım Mühendisi")).toBe("software dev");
    expect(roleKey("Full Stack Engineer")).toBe("fullstack dev");
  });
});

describe("roleFilter", () => {
  const profile = makeProfile();

  it("primary role", () => {
    expect(roleFilter(makeJob({ title: "Senior Backend Developer" }), profile)).toMatchObject({
      result: "pass",
      code: "ROLE_PRIMARY",
    });
    expect(roleFilter(makeJob({ title: "Backend Geliştirici", role_family: null }), profile).code).toBe("ROLE_PRIMARY");
  });

  it("secondary role", () => {
    expect(roleFilter(makeJob({ title: "Yazılım Mühendisi", role_family: null }), profile).code).toBe("ROLE_SECONDARY");
    expect(roleFilter(makeJob({ title: "Full-Stack Developer", role_family: null }), profile).code).toBe("ROLE_SECONDARY");
  });

  it("role.excluded is never accepted, even when a primary role also matches", () => {
    expect(roleFilter(makeJob({ title: "Teknik Destek Uzmanı" }), profile)).toMatchObject({
      result: "fail",
      code: "ROLE_EXCLUDED",
      detail: "Teknik Destek",
    });
    expect(roleFilter(makeJob({ title: "Stajyer Backend Developer" }), profile).code).toBe("ROLE_EXCLUDED");
    expect(roleFilter(makeJob({ title: "Satış Mühendisi" }), profile).code).toBe("ROLE_EXCLUDED");
  });

  it("role_family matches a role by its core word", () => {
    expect(roleFilter(makeJob({ title: "Ruby Developer", role_family: "backend" }), profile).code).toBe("ROLE_PRIMARY");
  });

  it('"Senior Java Developer" with role_family null → primary (Java in tech.core)', () => {
    expect(roleFilter(makeJob({ title: "Senior Java Developer", role_family: null }), profile)).toMatchObject({
      result: "pass",
      code: "ROLE_PRIMARY",
      detail: "Java (tech.core)",
    });
    expect(roleFilter(makeJob({ title: "PostgreSQL Mühendisi", role_family: null }), profile).code).toBe("ROLE_PRIMARY");
    expect(roleFilter(makeJob({ title: "Spring Boot Geliştirici", role_family: null }), profile).code).toBe("ROLE_PRIMARY");
  });

  it('"Kotlin Developer" with Kotlin only in tech.familiar → secondary', () => {
    const p = makeProfile({ tech: { familiar: ["Kotlin"] } });
    expect(roleFilter(makeJob({ title: "Kotlin Developer", role_family: null }), p)).toMatchObject({
      result: "pass",
      code: "ROLE_SECONDARY",
      detail: "Kotlin (tech.familiar)",
    });
  });

  it('"Node.js Backend Developer" and "Golang Engineer" read the tech word', () => {
    const p = makeProfile({ roles: { primary: ["API Developer"], secondary: [] }, tech: { core: ["Node.js"], familiar: ["Go"] } });
    expect(roleFilter(makeJob({ title: "Node.js Backend Developer", role_family: null }), p).code).toBe("ROLE_PRIMARY");
    expect(roleFilter(makeJob({ title: "Golang Engineer", role_family: null }), p).code).toBe("ROLE_SECONDARY");
  });

  it('"iOS Developer" for a Java backend profile does not pass', () => {
    expect(roleFilter(makeJob({ title: "iOS Developer", role_family: null }), profile)).toMatchObject({
      result: "unknown",
      code: "ROLE_UNMATCHED",
    });
  });

  it("excluded roles still win over a tech.core title", () => {
    const p = makeProfile({ roles: { excluded: ["Java Developer"] } });
    expect(roleFilter(makeJob({ title: "Senior Java Developer", role_family: null }), p).code).toBe("ROLE_EXCLUDED");
  });

  it("a title with only seniority words before the noun does not match by tech", () => {
    expect(roleFilter(makeJob({ title: "Senior Developer", role_family: null }), profile).code).toBe("ROLE_UNMATCHED");
  });

  it("a title matching no target role is queued, not skipped", () => {
    expect(roleFilter(makeJob({ title: "Ruby Developer", role_family: null }), profile)).toMatchObject({
      result: "unknown",
      code: "ROLE_UNMATCHED",
    });
  });

  it("no title and no role family → ROLE_UNKNOWN", () => {
    expect(roleFilter(makeJob({ title: null, role_family: null }), profile)).toMatchObject({
      result: "unknown",
      code: "ROLE_UNKNOWN",
    });
  });
});

describe("techFilter", () => {
  const profile = makeProfile();

  it("normalizes spellings", () => {
    expect(techKey("Node.js")).toBe("nodejs");
    expect(techKey("Postgres")).toBe("postgresql");
    expect(techKey(".NET Core")).toBe("dotnet");
    expect(techKey("K8s")).toBe("kubernetes");
  });

  it("overlap with core or familiar passes", () => {
    expect(techFilter(makeJob({ tech_stack: ["Go", "Postgres"] }), profile)).toMatchObject({
      result: "pass",
      code: "TECH_OVERLAP",
      detail: "Postgres",
    });
    expect(techFilter(makeJob({ tech_stack: ["k8s"] }), profile).code).toBe("TECH_OVERLAP");
    expect(techFilter(makeJob({ tech_stack: ["Spring"] }), profile).code).toBe("TECH_OVERLAP");
  });

  it("zero overlap fails: a Java backend profile and an iOS-only posting", () => {
    expect(techFilter(makeJob({ tech_stack: ["Swift", "SwiftUI", "iOS"] }), profile)).toMatchObject({
      result: "fail",
      code: "TECH_NO_OVERLAP",
    });
  });

  it("Java does not overlap JavaScript", () => {
    expect(techFilter(makeJob({ tech_stack: ["JavaScript"] }), profile).code).toBe("TECH_NO_OVERLAP");
  });

  it("null tech_stack → TECH_UNKNOWN", () => {
    expect(techFilter(makeJob({ tech_stack: null }), profile)).toMatchObject({ result: "unknown", code: "TECH_UNKNOWN" });
  });
});
