import { describe, expect, it } from "vitest";
import { detailHref, listHref, parseListHref, parseScore, parseSort } from "@/core/dashboard/lists";

describe("listHref", () => {
  it("keeps the page's own filters and drops empty ones, page 1 and one-time messages", () => {
    expect(listHref("/queue", { min: "70", q: "", sort: "score_desc", msg: "Onaylandı", err: "x", page: "2" })).toBe("/queue?min=70&sort=score_desc");
    expect(listHref("/applications", { status: ["applied", "offer"], page: "1" })).toBe("/applications?status=applied&status=offer");
    expect(listHref("/skipped", new URLSearchParams("code=X&page=3"))).toBe("/skipped?code=X&page=3");
    expect(listHref("/queue", {})).toBe("/queue");
  });
});

describe("parseListHref", () => {
  it("reads back what detailHref carries", () => {
    const back = listHref("/applications", { q: "a & b?", min: "60", status: ["queued"] });
    const carried = new URL(detailHref(7, back), "http://x").searchParams.get("back");
    expect(parseListHref(carried)).toEqual({ href: back, path: "/applications", label: "Başvurular" });
  });

  it.each([undefined, "", "https://evil.example/queue", "//evil.example", "/settings", "/queue/../settings", "/applications/5", "javascript:alert(1)", "toString"])(
    "refuses %s",
    (raw) => expect(parseListHref(raw)).toBeNull(),
  );

  it("drops parameters the page does not know", () => {
    expect(parseListHref("/queue?min=70&next=https://evil.example&msg=hi")!.href).toBe("/queue?min=70");
  });
});

it("parses scores and sorts, ignoring nonsense", () => {
  expect([parseScore("70"), parseScore(" 0 "), parseScore("101"), parseScore("-5"), parseScore("7.5"), parseScore(""), parseScore(undefined)]).toEqual([70, 0, null, null, null, null, null]);
  expect(parseSort("score_asc", "date_desc")).toBe("score_asc");
  expect(parseSort("constructor", "date_desc")).toBe("date_desc");
});
