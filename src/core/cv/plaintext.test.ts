import { describe, expect, it } from "vitest";
import { latexToSegments, markdownToSegments } from "@/core/cv/plaintext";

describe("latexToSegments", () => {
  it("keeps only the body text, one segment per macro argument and bullet", () => {
    const tex = String.raw`\documentclass{article}
\newcommand{\resumeItem}[1]{\item\small{#1}}
\begin{document}
% a comment with Kubernetes
\section{Experience}
\resumeSubheading{Backend Developer}{Mar 2025 -- Present}
\resumeItem{Built \textbf{REST} APIs in Java 17, 80\% faster}
\resumeItem{Wrote tests}
\end{document}
after the end`;
    expect(latexToSegments(tex)).toEqual([
      "Experience",
      "Backend Developer",
      "Mar 2025 – Present",
      "Built REST APIs in Java 17, 80% faster",
      "Wrote tests",
    ]);
  });

  it("drops lengths, environment options, column specs and link targets", () => {
    const tex = String.raw`\begin{document}
\vspace{-5pt}\begin{itemize}[leftmargin=0.15in, label={}]
\begin{tabular*}{0.97\textwidth}[t]{l@{\extracolsep{\fill}}r} Acme & Istanbul \\ \end{tabular*}
\href{https://github.com/me2}{\underline{github.com/me2}} $|$ \href{mailto:a@b.com}{a@b.com}
\end{itemize}
\end{document}`;
    expect(latexToSegments(tex)).toEqual(["Acme", "Istanbul"]);
  });

  it("works without a document environment", () => {
    expect(latexToSegments("Plain \\emph{text} here")).toEqual(["Plain text here"]);
  });
});

describe("markdownToSegments", () => {
  it("paragraphs, headings and list items are segments; single line breaks are spaces", () => {
    const md = "# Cover\n\nDear team,\n\nI built **REST** APIs\nin Java.\n\n- first item\n- second [link](https://x.io)\n";
    expect(markdownToSegments(md)).toEqual(["Cover", "Dear team,", "I built REST APIs in Java.", "first item", "second link"]);
  });
});
