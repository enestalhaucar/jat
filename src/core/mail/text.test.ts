import { describe, expect, it } from "vitest";
import { findTextParts, htmlToText, mailText, MAX_MAIL_TEXT_CHARS, snippet, stripQuoted, tidy, truncate } from "@/core/mail/text";

describe("findTextParts", () => {
  it("finds both alternatives inside nested multiparts and ignores attachments", () => {
    expect(
      findTextParts({
        type: "multipart/mixed",
        childNodes: [
          { type: "text/plain", part: "1", disposition: "attachment" },
          {
            type: "multipart/alternative",
            part: "2",
            childNodes: [
              { type: "text/plain", part: "2.1" },
              { type: "TEXT/HTML", part: "2.2" },
            ],
          },
        ],
      }),
    ).toEqual({ plain: "2.1", html: "2.2" });
  });

  it("uses part 1 for a single-part mail and skips an attached message", () => {
    expect(findTextParts({ type: "text/html" })).toEqual({ html: "1" });
    expect(
      findTextParts({
        type: "multipart/mixed",
        childNodes: [{ type: "message/rfc822", part: "1", childNodes: [{ type: "text/plain", part: "1.1" }] }],
      }),
    ).toEqual({});
  });
});

describe("htmlToText", () => {
  it("drops head, style, script and comments, keeps line breaks and entities", () => {
    const html =
      "<html><head><title>T</title><style>p{color:red}</style></head><body><!-- <p>no</p> --><p>Merhaba&nbsp;Enes,</p>" +
      "<script>alert('x')</script><div>Ba&#351;vurunuz al&#x131;nd&#305;. 1 < 2 &amp; 3</div></body></html>";
    expect(tidy(htmlToText(html))).toBe("Merhaba Enes,\n\nBaşvurunuz alındı. 1 < 2 & 3");
  });

  it("keeps http(s) links next to their text, drops others", () => {
    const html =
      '<a href="https://cal.test/x?a=1&amp;b=2">Pick a time</a> <a href="javascript:alert(1)">bad</a> <a href=\'https://a.test\'>https://a.test</a>';
    expect(tidy(htmlToText(html))).toBe("Pick a time (https://cal.test/x?a=1&b=2) bad https://a.test");
  });

  it("stays fast on hostile input", () => {
    const start = performance.now();
    htmlToText("<script".repeat(70_000));
    htmlToText("<a href=".repeat(60_000));
    htmlToText("<!--".repeat(120_000));
    htmlToText("<b>".repeat(170_000));
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it("survives truncated tags", () => {
    expect(htmlToText("Hello <b")).toBe("Hello ");
    expect(htmlToText("a <style>p{}")).toBe("a ");
  });
});

describe("stripQuoted", () => {
  it.each([
    ["Thanks!\n\nOn Mon, 14 Dec 2026 at 10:00, Enes <e@x.test> wrote:\n> old", "Thanks!"],
    ["Thanks!\n\nOn Mon, 14 Dec 2026 at 10:00, Enes\n<e@x.test> wrote:\nold", "Thanks!"],
    ["Teşekkürler\n14 Ara 2026 Pzt tarihinde Enes <e@x.test> şunu yazdı:\nold", "Teşekkürler"],
    ["Hi\n-----Original Message-----\nold", "Hi"],
    ["Hi\nFrom: Enes\nSent: Monday\nTo: HR\nSubject: x\nold", "Hi"],
    ["Merhaba\nKimden: Enes\nGönderildi: Pazartesi\nKime: İK\nold", "Merhaba"],
    ["Yes\n> quoted\nand no", "Yes\nand no"],
  ])("%j", (input, expected) => {
    expect(stripQuoted(input)).toBe(expected);
  });

  it("keeps a mail that is only a quote", () => {
    const forwarded = "---------- Forwarded message ---------\nFrom: HR\nWe are sorry.";
    expect(stripQuoted(forwarded)).toBe(forwarded);
  });

  it("does not cut ordinary sentences", () => {
    const text = "On Monday we will call you.\nFrom: 10:00 to 11:00";
    expect(stripQuoted(text)).toBe(text);
  });
});

describe("mailText and snippet", () => {
  it("prefers plain text, falls back to HTML when it is blank", () => {
    expect(mailText({ plain: "plain", html: "<p>html</p>" })).toBe("plain");
    expect(mailText({ plain: " \n ", html: "<p>html</p>" })).toBe("html");
    expect(mailText({})).toBe("");
  });

  it("truncates to 4000 characters without splitting an emoji", () => {
    const text = mailText({ plain: "x".repeat(10_000) });
    expect(text).toHaveLength(MAX_MAIL_TEXT_CHARS);
    expect(truncate("ab\u{1F600}cd", 4)).toBe("ab…");
  });

  it("removes control and zero-width characters", () => {
    expect(tidy("a​b\u0000c‮d\r\n e\tf")).toBe("abcd\ne f");
  });

  it("snippet is one line, at most 400 characters, without links", () => {
    expect(snippet("Hello\nthere https://x.test/abc?d=1 now")).toBe("Hello there [link] now");
    expect(snippet("y ".repeat(1000)).length).toBeLessThanOrEqual(400);
    expect(snippet(null)).toBe("");
  });
});
