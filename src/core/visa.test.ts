import { describe, expect, it } from "vitest";
import { makeJob, makeProfile, makeRemoteJob } from "@/core/rules/testing";
import { visaAnswer } from "@/core/visa";

/** RULES §7: the owner may work in TR and needs a visa elsewhere. */
const ask = (job: Parameters<typeof makeJob>[0], authorized = ["TR"], needs = true) =>
  visaAnswer(makeJob(job), makeProfile({ work_authorization: authorized }), { requires_visa_sponsorship: needs });

describe("visaAnswer", () => {
  it("a job in a country of work_authorization: no, whatever the profile says", () => {
    expect(ask({ location: "İstanbul, Türkiye" })).toEqual({ country: "TR", requires_sponsorship: false });
    expect(ask({ location: "Berlin (Hybrid)" }, ["TR", "DE"])).toEqual({ country: "DE", requires_sponsorship: false });
  });

  it("a job elsewhere: what the owner answered", () => {
    expect(ask({ location: "Berlin, Germany" })).toEqual({ country: "DE", requires_sponsorship: true });
    expect(ask({ location: "Berlin, DE" })).toEqual({ country: "DE", requires_sponsorship: true });
    expect(ask({ location: "Berlin, Germany" }, ["TR"], false)).toEqual({ country: "DE", requires_sponsorship: false });
  });

  it("no country: unknown", () => {
    for (const location of [null, "", "Remote", "Çorlu", "Headquarters"]) {
      expect(ask({ location }), String(location)).toEqual({ country: null, requires_sponsorship: null });
    }
    expect(visaAnswer(makeRemoteJob(), makeProfile(), { requires_visa_sponsorship: true }).requires_sponsorship).toBeNull(); // hires worldwide
  });

  it("a remote job without a place is where it hires from", () => {
    const remote = (regions: string[]) => ask({ location: "Remote", remote_type: "remote", remote_allowed_regions: regions });
    expect(remote(["TR"])).toEqual({ country: "TR", requires_sponsorship: false });
    expect(remote(["Germany"])).toEqual({ country: "DE", requires_sponsorship: true });
    expect(remote(["EU"])).toEqual({ country: null, requires_sponsorship: true }); // nowhere in it without a visa
    expect(remote(["TR", "DE"]).requires_sponsorship).toBeNull();
    expect(remote(["Mars"]).requires_sponsorship).toBeNull();
  });

  it("two possible countries count only when both give the same answer", () => {
    expect(ask({ location: "Istanbul / Berlin" })).toEqual({ country: null, requires_sponsorship: null });
    expect(ask({ location: "Amsterdam or remote / Berlin" }).requires_sponsorship).toBe(true);
    // Delaware or Germany
    expect(ask({ location: "Remote, DE" })).toEqual({ country: null, requires_sponsorship: true });
    expect(ask({ location: "Remote, DE" }, ["DE"]).requires_sponsorship).toBeNull();
    expect(ask({ location: "Remote, DE" }, ["US"]).requires_sponsorship).toBeNull();
    expect(ask({ location: "San Francisco, CA" }, ["US"])).toEqual({ country: "US", requires_sponsorship: false });
  });
});
