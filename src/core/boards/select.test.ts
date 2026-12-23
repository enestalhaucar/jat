import { describe, expect, it } from "vitest";
import { makeProfile } from "@/core/rules/testing";
import type { BoardPosting } from "./boards";
import { type Candidate, placeFit, rank, sieve } from "./select";

const posting = (o: Partial<BoardPosting> = {}): BoardPosting => ({
  site: "ashby", slug: "acme", company: "Acme", id: "1", title: "Backend Engineer", url: "https://jobs.ashbyhq.com/acme/1",
  places: ["İstanbul, Türkiye"], remote: false, published_at: null, text: "", ...o,
});
const profile = makeProfile();
const fit = (places: string[], remote: boolean | null = null, text: string | null = null, p = profile) => placeFit({ places, remote, text }, p);

describe("placeFit", () => {
  it("offices in the owner's country", () => {
    expect(fit(["İstanbul"])).toBe("onsite");
    expect(fit(["Kağıthane, TR"], false)).toBe("onsite");
    expect(fit(["London", "Istanbul, Turkey"], true)).toBe("remote");
  });

  it.each([
    [["Remote - EMEA"], null, "remote"],
    [["Home based - Worldwide"], null, "remote"],
    [["Middle East", "Dubai"], true, "remote"],
    [["Remote"], true, "remote_unclear"],
    [["Distributed"], null, "remote_unclear"],
    [["Europe - Remote"], null, "remote_unclear"],
    [["Remote", "Germany"], true, null],
    [["Remote - Brazil"], null, null],
    [["Seoul, South Korea"], true, null],
    [["Remote, US"], null, null],
    [["North America"], null, null],
  ])("remote %j → %s", (places, remote, expected) => expect(fit(places as string[], remote as boolean | null)).toBe(expected));

  it("the text may open the listed countries wider", () => {
    expect(fit(["Remote", "Croatia"], true, "It can be executed from anywhere in Europe and the US East Coast.")).toBe("remote_unclear");
    expect(fit(["United Kingdom"], true, "This role is remote and can be executed globally.")).toBe("remote_unclear");
    expect(fit(["United States"], true, "Work from anywhere in the US.")).toBeNull();
  });

  it("a place nobody can tell is kept, an office abroad only for those who would move", () => {
    expect(fit(["HQ"])).toBe("unknown");
    expect(fit([])).toBe("unknown");
    expect(fit(["Berlin"])).toBeNull();
    expect(fit(["Berlin"], null, null, makeProfile({ location: { relocation: true } }))).toBe("relocation");
  });

  it("owners who do not want remote work get offices only", () => {
    const office = makeProfile({ location: { remote: "none" } });
    expect(fit(["Remote - EMEA"], true, null, office)).toBeNull();
    expect(fit(["İstanbul"], true, null, office)).toBe("onsite");
  });
});

describe("sieve", () => {
  it("goes by the profile's roles, the title's seniority and the place", () => {
    expect(sieve(posting(), profile)).toEqual({ keep: true, role: "primary", fit: "onsite" });
    expect(sieve(posting({ title: "Software Engineer" }), profile)).toMatchObject({ keep: true, role: "secondary" });
    expect(sieve(posting({ title: "Accountant" }), profile)).toEqual({ keep: false, why: "role" });
    expect(sieve(posting({ title: "Staff Backend Engineer" }), profile)).toEqual({ keep: false, why: "seniority" });
    expect(sieve(posting({ title: "Backend Engineer Intern" }), profile)).toEqual({ keep: false, why: "seniority" });
    expect(sieve(posting({ places: ["Berlin"] }), profile)).toEqual({ keep: false, why: "location" });
  });
});

it("rank: place, then role, then the newest", () => {
  const c = (id: string, o: Partial<Omit<Candidate, "posting">>, published_at: string | null = null): Candidate => ({
    posting: posting({ id, url: `https://jobs.ashbyhq.com/acme/${id}`, published_at }), role: "primary", fit: "remote", ...o,
  });
  const sorted = rank([c("abroad", { fit: "relocation" }), c("unclear", { fit: "remote_unclear" }), c("second", { role: "secondary" }), c("undated", {}), c("old", {}, "2026-01-01"), c("new", { fit: "onsite" }, "2026-12-01")]);
  expect(sorted.map((x) => x.posting.id)).toEqual(["new", "old", "undated", "second", "unclear", "abroad"]);
});
