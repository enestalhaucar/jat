import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CvStatus, LinkedinStep } from "@/app/(dash)/settings/CvCard";
import type { CvView } from "@/io/cv/view";
import { importNotice } from "@/io/dashboard/cv-actions";
import type { LinkedinCvView } from "@/io/dashboard/linkedin-cv";

vi.mock("next/headers", () => ({}));
vi.mock("next/cache", () => ({}));

const base: CvView = {
  mode: "as_is",
  maxPages: 2,
  state: "none",
  sent: null,
  unused: null,
  pages: null,
  problem: null,
  log: [],
  preview: false,
  source: null,
};
/** What the owner reads: tags dropped, entities decoded. */
const render = (view: Partial<CvView>) => renderToStaticMarkup(createElement(CvStatus, { view: { ...base, ...view }, profile: "ayse" }));
const text = (view: Partial<CvView>) =>
  render(view).replace(/<[^>]+>/g, " ").replaceAll("&#x27;", "'").replaceAll("&lt;", "<").replaceAll("&amp;", "&").replace(/\s+/g, " ");

describe("CvStatus", () => {
  it("none: says what to upload", () => {
    expect(text({})).toMatch(/CV yok.*CV'ni PDF olarak yükle.*en fazla 2 sayfa/);
  });

  it("says which file is sent, with a link to exactly that file", () => {
    const pdf: Partial<CvView> = { state: "ready", sent: "pdf", pages: 2, source: { waiting: false } };
    expect(text(pdf)).toMatch(/Gönderilecek CV: yüklediğin PDF, olduğu gibi Aç Hazır · 2 sayfa/);
    expect(render(pdf)).toContain('href="/api/cv?file=source.pdf"');
    expect(text({ ...pdf, unused: "tex" })).toContain("Profilde bir .tex de var, o gönderilmez");
    const tex: Partial<CvView> = { state: "ready", sent: "tex", unused: "pdf", pages: 1, preview: true, source: { waiting: false } };
    expect(text(tex)).toMatch(/Gönderilecek CV: yüklediğin \.tex dosyasının derlenmiş hâli.*Profilde bir PDF de var/);
    expect(render(tex)).toContain('href="/api/cv?file=cv.pdf"');
    expect(render(tex)).not.toContain("source.pdf");
    expect(text({ mode: "tailored", state: "ready", pages: 1 })).toContain("Gönderilecek CV: her ilana göre uyarlanmış hâli");
  });

  it("a PDF that cannot be sent says why", () => {
    expect(text({ state: "unusable", sent: "pdf", problem: "okunabilir yazı yok" })).toMatch(/Gönderilemez okunabilir yazı yok/);
  });

  it("with tailoring a PDF waits for /jat-setup, with the command to copy and the PDF to open", () => {
    const t = text({ mode: "tailored", state: "pdf_waiting", source: { waiting: true } });
    expect(t).toContain("Claude Code'da `/jat-setup ayse` yaz, CV'ni .tex'e çevirip sana gösterecek");
    expect(render({ mode: "tailored", state: "pdf_waiting", source: { waiting: true } })).toContain('href="/api/cv?file=source.pdf"');
  });

  it("ready: the pages and a link to the compiled PDF", () => {
    expect(text({ state: "ready", pages: 1, preview: true })).toContain("Hazır · 1 sayfa");
    expect(render({ mode: "tailored", state: "ready", pages: 1, preview: true })).toContain('href="/api/cv?file=cv.pdf"');
    expect(render({ state: "ready", pages: 1 })).not.toContain("/api/cv");
  });

  it("too long: the page count, the rule and who shortens it", () => {
    expect(text({ state: "too_long", sent: "tex", pages: 3, preview: true })).toMatch(/3 sayfa Sınır 2 sayfa.*sen onaylarsın/);
    expect(text({ state: "too_long", sent: "pdf", pages: 3 })).not.toContain("jat-setup"); // nobody but the owner changes the PDF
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
    expect(text({ mode: "tailored", state: "ready", pages: 1, source: { waiting: true } })).toContain("Daha yeni bir PDF yükledin");
    expect(text({ state: "ready", pages: 1, source: { waiting: false } })).not.toContain("jat-setup");
  });
});

describe("LinkedinStep", () => {
  const cv = { name: "Ayse-Kaya-CV.pdf", hash: "h" };
  const step = (view: LinkedinCvView) => renderToStaticMarkup(createElement(LinkedinStep, { profile: "ayse", view }));

  it("offers the file under its sending name and asks for the confirmation, again after a change", () => {
    const never = step({ state: "never", cv, confirmedAt: null });
    expect(never).toContain('href="/api/cv?file=linkedin" download="Ayse-Kaya-CV.pdf"');
    expect(never).toContain("LinkedIn&#x27;e yükledim</button>");
    const changed = step({ state: "changed", cv, confirmedAt: "2026-12-15T09:00:00Z" });
    expect(changed).toContain("CV değişti, LinkedIn&#x27;e yeniden yükle");
    expect(changed).toContain("<button");
    const done = step({ state: "confirmed", cv, confirmedAt: "2026-12-15T22:30:00Z" });
    expect(done).toContain("LinkedIn&#x27;e yüklendi · 16.12.2026"); // the owner's calendar
    expect(done).not.toContain("<button");
  });

  it("with tailoring, or without a CV, there is nothing to upload", () => {
    for (const state of ["tailored", "no_cv"] as const) expect(step({ state, cv: null, confirmedAt: null })).not.toMatch(/<button|href/);
  });
});

describe("importNotice", () => {
  const built = (problem: null | { code: string; file: string; path: string; message_tr: string }) => ({
    ok: true as const,
    kind: "tex" as const,
    mode: "tailored" as const,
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
    expect(importNotice("ayse", built({ code: "CV_TOO_MANY_PAGES", file: "", path: "", message_tr: "" })).tone).toBe("error");
  });

  it("a PDF that is sent as it is: done, or the reason why not", () => {
    const pdf = { ok: true, kind: "pdf", mode: "as_is", pages: 2, readable_text: true, backup: null, problem: null } as const;
    expect(importNotice("ayse", pdf)).toMatchObject({ tone: "ok", text: expect.stringContaining("hiç değiştirilmeden gönderilecek") });
    const problem = { code: "CV_TOO_MANY_PAGES", file: "cv/source.pdf", path: "", message_tr: "CV 3 sayfa, sınır 2." };
    expect(importNotice("ayse", { ...pdf, pages: 3, problem })).toMatchObject({ tone: "error", text: expect.stringContaining("CV 3 sayfa, sınır 2.") });
  });

  it("with tailoring, a scanned PDF is called out", () => {
    const scan = { ok: true, kind: "pdf", mode: "tailored", pages: 1, readable_text: false, backup: null, problem: null } as const;
    expect(importNotice("ayse", scan).text).toContain("seçilebilir yazı yok");
  });
});
