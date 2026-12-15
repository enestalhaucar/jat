import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CvStatus } from "@/app/(dash)/settings/CvCard";
import type { CvView } from "@/io/cv/master";
import { importNotice } from "@/io/dashboard/cv-actions";

vi.mock("next/headers", () => ({}));
vi.mock("next/cache", () => ({}));

const base: CvView = { state: "none", pages: null, problem: null, log: [], preview: false, source: null };
/** What the owner reads: tags dropped, entities decoded. */
const render = (view: Partial<CvView>) => renderToStaticMarkup(createElement(CvStatus, { view: { ...base, ...view }, profile: "ayse" }));
const text = (view: Partial<CvView>) =>
  render(view).replace(/<[^>]+>/g, " ").replaceAll("&#x27;", "'").replaceAll("&lt;", "<").replaceAll("&amp;", "&").replace(/\s+/g, " ");

describe("CvStatus", () => {
  it("none: says what to upload", () => {
    expect(text({})).toMatch(/CV yok.*\.tex.*PDF'ini yükle/);
  });

  it("a PDF waits for /jat-setup, with the command to copy and the PDF to open", () => {
    const t = text({ state: "pdf_waiting", source: { waiting: true } });
    expect(t).toContain("Claude Code'da `/jat-setup ayse` yaz, CV'ni .tex'e çevirip sana gösterecek");
    expect(render({ state: "pdf_waiting", source: { waiting: true } })).toContain('href="/api/cv?file=source.pdf"');
  });

  it("ready: one page and a link to the compiled PDF", () => {
    expect(text({ state: "ready", pages: 1, preview: true })).toContain("Hazır · 1 sayfa");
    expect(render({ state: "ready", pages: 1, preview: true })).toContain('href="/api/cv?file=cv.pdf"');
    expect(render({ state: "ready", pages: 1 })).not.toContain("/api/cv");
  });

  it("too long: the page count, the rule and who shortens it", () => {
    expect(text({ state: "too_long", pages: 2, preview: true })).toMatch(/2 sayfa.*tek sayfa olmalı.*sen onaylarsın/);
  });

  it("failed: the problem once, and the log escaped", () => {
    const html = render({ state: "failed", problem: "cv/main.tex derlenemedi: x. Son satırlar: ! Undefined", log: ["! Undefined <script>"] });
    expect(html).toContain("cv/main.tex derlenemedi: x.");
    expect(html).not.toContain("Son satırlar");
    expect(html).toContain("&lt;script&gt;");
  });

  it("unbuilt and example CVs say what to do", () => {
    expect(text({ state: "unbuilt" })).toContain("Derle ve kontrol et");
    expect(text({ state: "example", problem: "Kendi CV'ni koy." })).toContain("Kendi CV'ni koy.");
  });

  it("a newer PDF next to a finished CV is pointed out", () => {
    expect(text({ state: "ready", pages: 1, source: { waiting: true } })).toContain("Daha yeni bir PDF yükledin");
    expect(text({ state: "ready", pages: 1, source: { waiting: false } })).not.toContain("jat-setup");
  });
});

describe("importNotice", () => {
  const built = (problem: null | { code: string; file: string; path: string; message_tr: string }) => ({
    ok: true as const,
    kind: "tex" as const,
    backup: "/x/cv/backup/main-1.tex",
    commented_out: 2,
    build: { hash: "h", pages: 1, problem, log: [], built_at: "" },
  });

  it("a built CV: success, the backup and what was adapted", () => {
    const n = importNotice("ayse", built(null));
    expect(n.tone).toBe("ok");
    expect(n.text).toMatch(/derlendi.*2 pdfTeX satırı.*cv\/backup/);
  });

  it("a CV that is not usable yet is an error, not a success", () => {
    expect(importNotice("ayse", built({ code: "CV_NOT_ONE_PAGE", file: "", path: "", message_tr: "" })).tone).toBe("error");
  });

  it("a scanned PDF is called out", () => {
    expect(importNotice("ayse", { ok: true, kind: "pdf", pages: 1, readable_text: false, backup: null }).text).toContain("seçilebilir yazı yok");
  });
});
