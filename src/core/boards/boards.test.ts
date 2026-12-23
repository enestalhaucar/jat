import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type Board, boardFromUrl, detailUrl, htmlToText, listUrls, parseCompanies, parseDetail, parseList, sameBoard } from "./boards";

const board = (site: Board["site"], slug = "acme"): Board => ({ site, slug, company: "Acme" });

describe("companies.txt", () => {
  const boards = parseCompanies(readFileSync(new URL("./companies.txt", import.meta.url), "utf8"));

  it("is valid and lists no board twice", () => {
    expect(boards.length).toBeGreaterThan(50);
    for (const [i, b] of boards.entries()) expect(boards.findIndex((o) => sameBoard(o, b)), `${b.site} ${b.slug}`).toBe(i);
  });

  it("refuses a line it does not understand and says which one", () => {
    expect(() => parseCompanies("# ok\nlever acme | Acme\nworkable acme | Acme")).toThrow(/line 3/);
    expect(() => parseCompanies("lever acme")).toThrow(/line 1/);
    expect(() => parseCompanies("lever ../x | Acme")).toThrow(/line 1/);
  });
});

describe("boardFromUrl", () => {
  it.each([
    ["https://jobs.ashbyhq.com/ElevenLabs/1b90a2b2-1352?utm=x", "ashby", "ElevenLabs"],
    ["https://jobs.lever.co/getmidas", "lever", "getmidas"],
    ["https://job-boards.eu.greenhouse.io/sportygroup/jobs/5041600101", "greenhouse", "sportygroup"],
    ["https://boards.greenhouse.io/embed/job_board?for=acme", "greenhouse", "acme"],
    ["https://careers.smartrecruiters.com/CRENNO", "smartrecruiters", "CRENNO"],
  ])("%s", (url, site, slug) => expect(boardFromUrl(url)).toEqual({ site, slug }));

  it.each(["https://acme.com/careers", "https://jobs.lever.co/", "https://jobs.lever.co.evil.test/acme", "acme", "https://jobs.lever.co/%2e%2e%2fx"])(
    "%s is no board",
    (url) => expect(boardFromUrl(url)).toBeNull(),
  );
});

describe("parseList", () => {
  it("greenhouse: hosted address kept, a company page without the job's id replaced", () => {
    const list = parseList(board("greenhouse"), {
      jobs: [
        { id: 1, title: " iOS Developer ", absolute_url: "https://job-boards.greenhouse.io/acme/jobs/1", location: { name: "Remote - EMEA" }, first_published: "2026-11-02T11:40:31-05:00" },
        { id: 2, title: "A", absolute_url: "https://acme.com/jobs/?gh_jid=2", location: null },
        { id: 3, title: "B", absolute_url: "https://acme.com/jobs/b", location: { name: "" } },
        { id: 4, title: "", absolute_url: "https://acme.com/jobs/c" },
      ],
    })!;
    expect(list.map((p) => p.url)).toEqual(["https://job-boards.greenhouse.io/acme/jobs/1", "https://acme.com/jobs/?gh_jid=2", "https://job-boards.greenhouse.io/acme/jobs/3"]);
    expect(list[0]).toMatchObject({ site: "greenhouse", company: "Acme", id: "1", title: "iOS Developer", places: ["Remote - EMEA"], remote: null, published_at: "2026-11-02T16:40:31.000Z", text: null });
    expect(list[2]!.places).toEqual([]);
  });

  it("lever: every location, the work type and the whole text", () => {
    const [p] = parseList(board("lever"), [
      {
        id: "x1",
        text: "iOS Developer",
        hostedUrl: "https://jobs.lever.co/acme/x1",
        categories: { location: "İstanbul", allLocations: ["İstanbul", "Ankara"] },
        country: "TR",
        workplaceType: "hybrid",
        createdAt: 1770898041229,
        descriptionPlain: "Intro",
        lists: [{ text: "You bring", content: "<li>Swift &amp; SwiftUI</li><li>2+ years</li>" }],
        additionalPlain: "Apply",
      },
    ])!;
    expect(p).toMatchObject({ places: ["İstanbul", "Ankara", "TR"], remote: false, text: "Intro\n\nYou bring\n- Swift & SwiftUI\n- 2+ years\n\nApply" });
  });

  it("ashby: unlisted jobs are left out", () => {
    const job = { id: "a", title: "Mobile Engineer", jobUrl: "https://jobs.ashbyhq.com/acme/a", location: "Remote", secondaryLocations: [{ location: "Croatia" }], isRemote: true, descriptionPlain: "Text" };
    const list = parseList(board("ashby"), { jobs: [job, { ...job, id: "b", isListed: false }] })!;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ places: ["Remote", "Croatia"], remote: true, text: "Text" });
  });

  it("smartrecruiters: address built from the company and the id", () => {
    const [p] = parseList(board("smartrecruiters", "CRENNO"), {
      content: [{ id: "744000140835012", name: "Flutter Developer", company: { identifier: "CRENNO" }, location: { city: "Istanbul", country: "tr", remote: false } }],
    })!;
    expect(p).toMatchObject({ url: "https://jobs.smartrecruiters.com/CRENNO/744000140835012", places: ["Istanbul, TR"], remote: false, text: null });
  });

  it("another shape is an error, not an empty list", () => {
    for (const site of ["greenhouse", "lever", "ashby", "smartrecruiters"] as const) {
      expect(parseList(board(site), { ok: false }), site).toBeNull();
      expect(parseList(board(site), null), site).toBeNull();
    }
    expect(parseList(board("lever"), [])).toEqual([]);
  });
});

describe("addresses and texts", () => {
  it("asks SmartRecruiters once per country", () => {
    expect(listUrls(board("smartrecruiters"), ["TR", "DE"])).toHaveLength(2);
    expect(listUrls(board("ashby"), ["TR", "DE"])).toHaveLength(1);
  });

  it("only greenhouse and smartrecruiters need a second request for the text", () => {
    expect(detailUrl({ site: "greenhouse", slug: "acme", id: "1" })).toBe("https://boards-api.greenhouse.io/v1/boards/acme/jobs/1");
    expect(detailUrl({ site: "lever", slug: "acme", id: "1" })).toBeNull();
  });

  it("parseDetail reads greenhouse's doubly escaped HTML and smartrecruiters' sections", () => {
    expect(parseDetail("greenhouse", { content: "&lt;p&gt;Swift &amp;amp; UIKit&lt;/p&gt;&lt;ul&gt;&lt;li&gt;2 years&lt;/li&gt;&lt;/ul&gt;" })).toBe("Swift & UIKit\n\n- 2 years");
    expect(parseDetail("smartrecruiters", { jobAd: { sections: { a: { title: "Role", text: "<p>Build</p>" }, b: { title: "", text: "" } } } })).toBe("Role\nBuild");
    expect(parseDetail("greenhouse", {})).toBeNull();
  });

  it("htmlToText drops scripts and tags", () => {
    expect(htmlToText("<h2>Hi</h2><script>x()</script><p>a&nbsp;b &#8217;</p>")).toBe("Hi\na b ’");
  });
});
