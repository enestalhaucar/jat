import { readFileSync } from "node:fs";
import { latexToSegments } from "@/core/cv/plaintext";

/**
 * Fabrication check (RULES §1.1, §6.1): a tailored CV (or a cover letter) may reorder, trim and
 * reword the master CV, but must not bring in facts the master does not contain. Text-only and
 * deterministic; it compares plain words, not LaTeX.
 *
 * ERRORS — a token in the tailored text that the master lacks:
 *   number  numbers, percentages, years, metrics and number words ("10M", "40%", "2019", "five")
 *   tech    a known technology term from tech-terms.txt ("Kubernetes", "Spring Boot")
 *   name    an organization-like name: two or more Capitalized words in a row (the first word of
 *           a sentence does not count, except in a title-like segment such as a job title or a
 *           company line), or one word with internal capitals or a leading acronym ("PayPal", "AWS")
 * WARNINGS — any other new Capitalized word that is not the first word of a sentence.
 *
 * Known limits: a new combination of words that all appear in the master ("Acme Bank" when both
 * words exist) passes; spelled-out numbers are covered from two to fifty plus hundred/thousand/
 * million/billion; synonyms of a master term need the alias in tech-terms.txt.
 */

export type FabricationKind = "number" | "tech" | "name";

export interface FabricationError {
  token: string;
  kind: FabricationKind;
}

export interface FabricationWarning {
  token: string;
  kind: "capitalized";
}

export interface FabricationResult {
  ok: boolean;
  errors: FabricationError[];
  warnings: FabricationWarning[];
}

// ---------------------------------------------------------------------------------------------
// Tech terms

export interface TechTerm {
  /** First alias as written in the list. */
  label: string;
  patterns: RegExp[];
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Whole-word, space-flexible matcher for a phrase ("Spring Boot", "C++", ".NET"). */
export function phraseRegExp(phrase: string, caseSensitive = false): RegExp {
  const body = phrase.trim().split(/\s+/).map(escapeRegExp).join("\\s+");
  return new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}+#])`, caseSensitive ? "gu" : "giu");
}

/** Parses tech-terms.txt: one term per line, "|" between aliases, "=" for a case-sensitive alias. */
export function parseTechTerms(text: string): TechTerm[] {
  const terms: TechTerm[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue; // whole-line comments only: "C#" is a term
    const aliases = line
      .split("|")
      .map((a) => a.trim())
      .filter((a) => a !== "" && a !== "=");
    if (aliases.length === 0) continue;
    terms.push({
      label: aliases[0]!.replace(/^=/, ""),
      patterns: aliases.map((a) => (a.startsWith("=") ? phraseRegExp(a.slice(1), true) : phraseRegExp(a))),
    });
  }
  return terms;
}

let cachedTerms: TechTerm[] | undefined;

export function defaultTechTerms(): TechTerm[] {
  cachedTerms ??= parseTechTerms(readFileSync(new URL("./tech-terms.txt", import.meta.url), "utf8"));
  return cachedTerms;
}

// ---------------------------------------------------------------------------------------------
// Tokens

/** Words that are never "new": the pronoun I, salutations, closings and CV section headers. */
const STOPWORDS = new Set(
  [
    "i",
    "dear",
    "hiring",
    "manager",
    "managers",
    "team",
    "recruiter",
    "recruiting",
    "sir",
    "madam",
    "hello",
    "hi",
    "sincerely",
    "regards",
    "best",
    "kind",
    "warm",
    "warmest",
    "yours",
    "faithfully",
    "truly",
    "respectfully",
    "cheers",
    "thank",
    "thanks",
    "mr",
    "mrs",
    "ms",
    "summary",
    "profile",
    "objective",
    "experience",
    "education",
    "projects",
    "skills",
    "technical",
    "present",
    "current",
  ],
);

const NUMBER_WORDS: Record<string, string> = {
  two: "2",
  three: "3",
  four: "4",
  five: "5",
  six: "6",
  seven: "7",
  eight: "8",
  nine: "9",
  ten: "10",
  eleven: "11",
  twelve: "12",
  fifteen: "15",
  twenty: "20",
  thirty: "30",
  forty: "40",
  fifty: "50",
};

/** Magnitude words and the metric suffix that stands for them in the master ("10M"). */
const MAGNITUDES: Record<string, RegExp | undefined> = {
  hundred: undefined,
  thousand: /\dk\+?$/,
  million: /\dm\+?$/,
  billion: /\d(?:b|bn)\+?$/,
  dozen: undefined,
};

/** Small words that may sit inside a name ("Bank of America") or a title-like segment. */
const CONNECTORS = new Set(["of", "de"]);
const SMALL_WORDS = new Set(["of", "and", "de", "for", "the", "in", "at", "on", "to", "a", "an", "with", "by", "&"]);
const MAX_TITLE_WORDS = 8;

const TOKEN_RE = /[\p{L}\p{N}](?:[\p{L}\p{N}'’.+#%-]*[\p{L}\p{N}+#%])?/gu;
const SENTENCE_END_RE = /[.!?;:|•–]/;

interface Token {
  text: string;
  /** Text between the previous token (or segment start) and this one. */
  gap: string;
  sentenceStart: boolean;
}

function tokenize(segment: string): Token[] {
  const tokens: Token[] = [];
  let last = 0;
  for (const m of segment.matchAll(TOKEN_RE)) {
    const gap = segment.slice(last, m.index);
    tokens.push({ text: m[0], gap, sentenceStart: tokens.length === 0 || SENTENCE_END_RE.test(gap) });
    last = m.index + m[0].length;
  }
  return tokens;
}

const hasDigit = (t: string) => /\p{N}/u.test(t);
const isCapitalized = (t: string) => /^\p{Lu}/u.test(t);
/** "PayPal", "GitHub", "iOS", "AWS", "JUnit", "APIs". */
const isNameLike = (t: string) => /\p{Ll}\p{Lu}/u.test(t) || /^\p{Lu}{2,}/u.test(t);

function wordKey(t: string): string {
  return t.toLowerCase().replace(/['’]s$/, "");
}

function numberKey(t: string): string {
  return t.toLowerCase().replace(/(\d),(?=\d{3}(?!\d))/g, "$1");
}

const numericPart = (key: string) => /^\d+(?:\.\d+)?/.exec(key)?.[0];

interface MasterIndex {
  text: string;
  words: Set<string>;
  numbers: Set<string>;
  numeric: Set<string>;
}

function indexMaster(segments: string[]): MasterIndex {
  const words = new Set<string>();
  const numbers = new Set<string>();
  const numeric = new Set<string>();
  for (const seg of segments) {
    for (const { text } of tokenize(seg)) {
      if (hasDigit(text)) {
        const key = numberKey(text);
        numbers.add(key);
        const n = numericPart(key);
        if (n) numeric.add(n);
        continue;
      }
      const key = wordKey(text);
      words.add(key);
      for (const part of key.split("-")) words.add(part);
      const asDigits = NUMBER_WORDS[key];
      if (asDigits) numeric.add(asDigits);
    }
  }
  return { text: segments.join("\n"), words, numbers, numeric };
}

// ---------------------------------------------------------------------------------------------
// Comparison

export interface CompareOptions {
  /**
   * Phrases the posting itself supplies (company name, job title). Verbatim occurrences are
   * ignored by every check; their words count as known for the capitalized-word checks.
   */
  allow?: string[];
  terms?: TechTerm[];
}

class Findings {
  readonly errors: FabricationError[] = [];
  readonly warnings: FabricationWarning[] = [];
  private readonly seen = new Set<string>();

  error(token: string, kind: FabricationKind): void {
    const key = `${kind}:${token.toLowerCase()}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.errors.push({ token, kind });
  }

  warn(token: string): void {
    const key = `w:${token.toLowerCase()}`;
    if (this.seen.has(key) || this.errors.some((e) => e.token.toLowerCase() === token.toLowerCase())) return;
    this.seen.add(key);
    this.warnings.push({ token, kind: "capitalized" });
  }

  result(): FabricationResult {
    const errorTokens = new Set(this.errors.map((e) => e.token.toLowerCase()));
    const warnings = this.warnings.filter((w) => !errorTokens.has(w.token.toLowerCase()));
    return { ok: this.errors.length === 0, errors: this.errors, warnings };
  }
}

function isTitleSegment(tokens: Token[]): boolean {
  const words = tokens.filter((t) => !hasDigit(t.text) && !SMALL_WORDS.has(t.text.toLowerCase()));
  return words.length > 0 && words.length <= MAX_TITLE_WORDS && words.every((t) => isCapitalized(t.text));
}

/** Compares already extracted plain-text segments. */
export function compareSegments(tailored: string[], master: string[], opts: CompareOptions = {}): FabricationResult {
  const terms = opts.terms ?? defaultTechTerms();
  const m = indexMaster(master);
  const out = new Findings();

  // Allowed phrases (cover letters): cut verbatim occurrences, remember their words.
  const allowWords = new Set<string>();
  let segments = tailored;
  for (const phrase of (opts.allow ?? []).map((p) => p.trim()).filter((p) => p !== "")) {
    const re = phraseRegExp(phrase);
    segments = segments.map((seg) => seg.replace(re, " , "));
    for (const { text } of tokenize(phrase)) allowWords.add(wordKey(text));
  }
  const text = segments.join("\n");

  // Tech terms.
  const techWords = new Set<string>();
  const techTokens = new Set<string>();
  for (const term of terms) {
    const matches = term.patterns.flatMap((re) => [...text.matchAll(re)].map((x) => x[0]));
    if (matches.length === 0) continue;
    for (const match of matches) {
      techTokens.add(match.toLowerCase());
      for (const w of match.toLowerCase().split(/[\s/]+/)) techWords.add(wordKey(w));
    }
    if (!term.patterns.some((re) => new RegExp(re.source, re.flags).test(m.text))) out.error(matches[0]!, "tech");
  }

  const known = (word: string) => {
    const key = wordKey(word);
    if (m.words.has(key) || allowWords.has(key) || techWords.has(key) || STOPWORDS.has(key) || /^i['’]/.test(key)) return true;
    return key.includes("-") && key.split("-").every((p) => p === "" || m.words.has(p) || techWords.has(p));
  };

  for (const seg of segments) {
    const tokens = tokenize(seg);
    const title = isTitleSegment(tokens);

    // Numbers and number words.
    for (const { text: tok } of tokens) {
      const lower = tok.toLowerCase();
      if (hasDigit(tok)) {
        if (techTokens.has(lower) || techWords.has(lower)) continue;
        const key = numberKey(tok);
        const bare = /^\d+(?:\.\d+)?$/.test(key);
        if (!m.numbers.has(key) && !(bare && m.numeric.has(key))) out.error(tok, "number");
        continue;
      }
      const digits = NUMBER_WORDS[lower];
      if (digits !== undefined && !m.words.has(lower) && !m.numeric.has(digits)) out.error(tok, "number");
      const magnitude = lower.replace(/s$/, "");
      if (magnitude in MAGNITUDES) {
        const suffix = MAGNITUDES[magnitude];
        const present =
          m.words.has(magnitude) || m.words.has(`${magnitude}s`) || (suffix !== undefined && [...m.numbers].some((n) => suffix.test(n)));
        if (!present) out.error(tok, "number");
      }
    }

    // Capitalized runs.
    for (let i = 0; i < tokens.length; ) {
      const t = tokens[i]!;
      if (hasDigit(t.text) || !isCapitalized(t.text)) {
        i++;
        continue;
      }
      const run: Token[] = [t];
      let j = i + 1;
      while (j < tokens.length) {
        const next = tokens[j]!;
        const plainGap = /^\s+$/.test(next.gap) || /^\s*&\s*$/.test(next.gap);
        if (plainGap && !hasDigit(next.text) && isCapitalized(next.text)) {
          run.push(next);
          j++;
          continue;
        }
        const after = tokens[j + 1];
        if (
          /^\s+$/.test(next.gap) &&
          CONNECTORS.has(next.text.toLowerCase()) &&
          after !== undefined &&
          /^\s+$/.test(after.gap) &&
          !hasDigit(after.text) &&
          isCapitalized(after.text)
        ) {
          run.push(next, after);
          j += 2;
          continue;
        }
        break;
      }
      i = j;

      let words = run;
      if (run[0]!.sentenceStart && !title) {
        const first = run[0]!.text;
        if (isNameLike(first) && !known(first)) out.error(first, "name");
        words = run.slice(1);
      }
      while (words.length > 0 && CONNECTORS.has(words[0]!.text.toLowerCase())) words = words.slice(1);
      if (words.length === 0) continue;
      const capitalized = words.filter((w) => !CONNECTORS.has(w.text.toLowerCase()));
      if (!capitalized.some((w) => !known(w.text))) continue;

      const phrase = words.map((w, k) => (k === 0 ? w.text : `${/&/.test(w.gap) ? " & " : " "}${w.text}`)).join("");
      if (capitalized.length >= 2) out.error(phrase, "name");
      else if (isNameLike(capitalized[0]!.text)) out.error(phrase, "name");
      else out.warn(phrase);
    }
  }

  return out.result();
}

/** Tailored CV (.tex) vs the master CV (.tex). */
export function checkCvFabrication(tailoredTex: string, masterTex: string, opts: CompareOptions = {}): FabricationResult {
  return compareSegments(latexToSegments(tailoredTex), latexToSegments(masterTex), opts);
}
