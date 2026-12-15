import { type FabricationError, type FabricationWarning, compareSegments } from "@/core/cv/fabrication";
import { LINK_RE, latexToSegments, stripComments } from "@/core/cv/plaintext";

/**
 * Does the .tex that was written from the owner's PDF say only what the PDF says (RULES §1.1)?
 * Same comparison as the fabrication check (numbers, years, technologies, names), with the PDF's
 * text as the master, plus e-mail addresses and links.
 *
 * What it cannot see: facts that are all in the PDF but put together wrongly (a date at the wrong
 * employer, a bullet under the wrong job) and rewritten sentences. The owner's own look at the fact
 * list stays the guard; this only catches what was added, mistyped or left over from the template.
 */

export interface SourceFinding {
  token: string;
  kind: FabricationError["kind"] | "link";
}

export interface SourceComparison {
  /** In the .tex but not in the PDF. */
  errors: SourceFinding[];
  warnings: FabricationWarning[];
  /** In the PDF but not in the .tex: left out on purpose, or forgotten. Information only. */
  dropped: SourceFinding[];
  /** Share (0-1) of the .tex's words that the PDF text has. Low: the text layer is not usable. */
  coverage: number;
}

/** Below this the PDF's text (or its language) is too different for the comparison to mean much. */
export const MIN_COVERAGE = 0.6;

/** Ligatures, accents, hyphens and the Turkish i: a PDF and a typed text often write the same word differently. */
export function foldPdfText(s: string): string {
  return s
    .normalize("NFKC")
    .replace(/[\u00AD\u2010\u2011]/g, "-")
    .replace(/ı/g, "i")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/(\d)\s+(?=%)/g, "$1");
}

/** Joins a line that ends in a hyphen with the next one. "micro-" + "services" may be one word or two. */
function joinHyphens(lines: string[], glue: "" | "-"): string[] {
  const out: string[] = [];
  let open = false;
  for (const line of lines) {
    if (open && /^[\p{L}\p{N}]/u.test(line)) out.push(out.pop()!.replace(/-$/, glue) + line);
    else out.push(line);
    open = /[\p{L}\p{N}]-$/u.test(line);
  }
  return out;
}

/**
 * The text of a PDF to compare with, folded: the text it is compared with must go through
 * foldPdfText too. A word split at a line end is there in every reading ("AI-" + "assisted").
 */
export function pdfSegments(pdfLines: string[]): string[] {
  const lines = pdfLines.map(foldPdfText);
  return [...lines, ...joinHyphens(lines, ""), ...joinHyphens(lines, "-")];
}

/** "E X P E R I E N C E": a heading set with letter spacing. */
const SPACED_HEADING = /^(?:\p{L}{1,2} ){3,}\p{L}{1,2}$/u;

function normalizeLink(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/^mailto:/, "")
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/[.,;:)\]/]+$/, "");
}

function linksInTex(tex: string): string[] {
  const body = /\\begin\s*\{document\}([\s\S]*)/.exec(stripComments(tex))?.[1] ?? "";
  const plain = body.replace(/\\([_%&#~])/g, "$1").replace(/[{}\\$|]/g, " ");
  return [...new Set([...plain.matchAll(LINK_RE)].map((m) => normalizeLink(m[0])))].filter((l) => l !== "");
}

const words = (segments: string[]) => new Set(segments.join(" ").toLowerCase().match(/\p{L}{4,}/gu) ?? []);

/**
 * Share (0-1) of the .tex's words that the PDF text has. Needs no term list, so it also works in the
 * dashboard, whose bundle cannot read tech-terms.txt.
 */
export function sourceCoverage(tex: string, pdfLines: string[]): number {
  const own = words(latexToSegments(tex).map(foldPdfText));
  const source = words(pdfSegments(pdfLines));
  const found = [...own].filter((w) => source.has(w)).length;
  return own.size === 0 ? 0 : Math.round((found / own.size) * 100) / 100;
}

export function compareWithSource(tex: string, source: { lines: string[]; links: string[] }): SourceComparison {
  const own = latexToSegments(tex).map(foldPdfText);
  const lines = source.lines.map(foldPdfText);
  const all = pdfSegments(source.lines);
  const { errors, warnings } = compareSegments(own, all);

  const squashed = lines.join("").replace(/\s+/g, "").toLowerCase();
  const targets = new Set(source.links.map((l) => foldPdfText(normalizeLink(l))));
  const links = linksInTex(tex).filter((l) => !targets.has(foldPdfText(l)) && !squashed.includes(foldPdfText(l)));

  return {
    errors: [...errors, ...links.map((token): SourceFinding => ({ token, kind: "link" }))],
    warnings,
    dropped: compareSegments(joinHyphens(lines, "").filter((l) => !SPACED_HEADING.test(l)), own).errors,
    coverage: sourceCoverage(tex, source.lines),
  };
}
