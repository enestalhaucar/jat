/**
 * LaTeX and Markdown → plain text for the fabrication check. The result is a list of SEGMENTS:
 * runs of text that belong together (a bullet, a macro argument, a paragraph). A segment start is
 * treated like a sentence start, so words from two neighbouring bullets never form one name.
 *
 * Layout noise is dropped so that tightening a CV to fit its pages (`\vspace{-6pt}`) never reads as
 * a new number: the preamble, comments, lengths (`5pt`, `0.97\textwidth`), environment names and
 * options, `\href` targets, URLs and e-mail addresses.
 */

/** Commands whose first N brace arguments are not text. */
const DROP_ARGS: Record<string, number> = {
  href: 1,
  url: 1,
  vspace: 1,
  hspace: 1,
  setlength: 2,
  addtolength: 2,
  label: 1,
  ref: 1,
  cite: 1,
  includegraphics: 1,
  input: 1,
  include: 1,
  color: 1,
  textcolor: 1,
  fontsize: 2,
  pagestyle: 1,
  thispagestyle: 1,
  hypersetup: 1,
  newcommand: 2,
  renewcommand: 2,
  titleformat: 1,
  begin: 1,
  end: 1,
  rule: 2,
  phantom: 1,
  hphantom: 1,
  vphantom: 1,
};

/** Formatting commands whose argument stays inside the surrounding segment. */
const INLINE = new Set([
  "textbf",
  "textit",
  "emph",
  "underline",
  "uline",
  "texttt",
  "textsc",
  "textrm",
  "textsf",
  "textnormal",
  "textup",
  "textsl",
  "mbox",
  "hbox",
  "small",
  "footnotesize",
  "scriptsize",
  "large",
  "Large",
  "normalsize",
]);

/** Environments followed by column specs / widths that are not text. */
const SPEC_ENVS = new Set(["tabular", "tabular*", "tabularx", "array", "minipage", "multicols", "longtable"]);

const BREAK = "\n";

/** Index just past the brace group that starts at s[i] === "{" (escaped braces are skipped). */
function skipGroup(s: string, i: number, open = "{", close = "}"): number {
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    const c = s[j];
    if (c === "\\") {
      j++;
      continue;
    }
    if (c === open) depth++;
    else if (c === close) {
      depth--;
      if (depth === 0) return j + 1;
    }
  }
  return s.length;
}

function skipSpaces(s: string, i: number): number {
  while (i < s.length && /\s/.test(s[i]!)) i++;
  return i;
}

export function stripComments(tex: string): string {
  return tex.replace(/(^|[^\\])%.*$/gm, "$1");
}

function documentBody(tex: string): string {
  const begin = /\\begin\s*\{document\}/.exec(tex);
  let body = begin ? tex.slice(begin.index + begin[0].length) : tex;
  const end = /\\end\s*\{document\}/.exec(body);
  if (end) body = body.slice(0, end.index);
  return body;
}

const LENGTH_RE =
  /[-+]?\d*\.?\d+\s*(?:pt|in|em|ex|cm|mm|bp|sp|pc|mu)(?![a-zA-Z])|[-+]?\d*\.?\d+\s*(?=\\(?:textwidth|linewidth|columnwidth|baselineskip|paperwidth|textheight|hsize|vsize)\b)/g;

/** URLs, bare domains and e-mail addresses: never compared. */
export const LINK_RE =
  /\b(?:https?:\/\/|mailto:|www\.)\S+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|\b[\w-]+(?:\.[\w-]+)*\.(?:com|org|net|io|dev|me|co|tr|app|ai|edu)(?:\/\S*)?/gi;

function finish(text: string): string[] {
  return text
    .replace(LINK_RE, " ")
    .split(BREAK)
    .map((seg) => seg.replace(/\s+/g, " ").trim())
    .filter((seg) => /[\p{L}\p{N}]/u.test(seg));
}

/** LaTeX source → plain text segments (only the document body). */
export function latexToSegments(tex: string): string[] {
  const s = documentBody(stripComments(tex)).replace(LENGTH_RE, " ").replace(/\r\n?/g, "\n").replace(/\n[ \t]*\n/g, "\u0000");
  let out = "";
  const frames: boolean[] = []; // true = inline group (no segment break)
  let pendingInline = false;

  for (let i = 0; i < s.length; ) {
    const c = s[i]!;

    if (c === "\\") {
      const name = /^[a-zA-Z]+\*?/.exec(s.slice(i + 1))?.[0];
      if (!name) {
        const next = s[i + 1] ?? "";
        if (next === "\\") {
          out += BREAK;
          i += 2;
          i = s[skipSpaces(s, i)] === "[" ? skipGroup(s, skipSpaces(s, i), "[", "]") : i;
        } else if ("%&$#_{}".includes(next)) {
          out += next;
          i += 2;
        } else {
          out += " "; // \, \; \! \  and accents (\' \" ...): the letter that follows stays
          i += 2;
        }
        continue;
      }
      i += 1 + name.length;
      const bare = name.replace(/\*$/, "");

      if (bare === "item") {
        out += BREAK;
        i = s[skipSpaces(s, i)] === "[" ? skipGroup(s, skipSpaces(s, i), "[", "]") : i;
        continue;
      }
      const drop = DROP_ARGS[bare];
      if (drop !== undefined) {
        let env = "";
        for (let n = 0; n < drop; n++) {
          let j = skipSpaces(s, i);
          if (s[j] === "[") j = skipSpaces(s, skipGroup(s, j, "[", "]"));
          if (s[j] === "\\" && (bare === "newcommand" || bare === "renewcommand") && n === 0) {
            // \newcommand\foo{...}
            const m = /^\\[a-zA-Z]+/.exec(s.slice(j));
            i = j + (m?.[0].length ?? 1);
            continue;
          }
          if (s[j] !== "{") break;
          const end = skipGroup(s, j);
          if (n === 0) env = s.slice(j + 1, end - 1).trim();
          i = end;
        }
        if (bare === "begin") {
          // options and column specs: \begin{tabular*}{0.97\textwidth}[t]{l@{}r}
          for (let specs = 0; ; ) {
            const j = skipSpaces(s, i);
            if (s[j] === "[") i = skipGroup(s, j, "[", "]");
            else if (s[j] === "{" && SPEC_ENVS.has(env) && specs < 2) {
              i = skipGroup(s, j);
              specs++;
            } else break;
          }
        }
        out += bare === "href" ? "" : BREAK;
        continue;
      }
      if (INLINE.has(bare)) {
        pendingInline = s[skipSpaces(s, i)] === "{";
        out += " ";
        continue;
      }
      out += " "; // any other command (\resumeItem, \scshape, \Huge, ...) is dropped
      continue;
    }

    if (c === "{") {
      frames.push(pendingInline);
      if (!pendingInline) out += BREAK;
      pendingInline = false;
      i++;
      continue;
    }
    if (c === "}") {
      const inline = frames.pop() ?? false;
      if (!inline) out += BREAK;
      i++;
      continue;
    }
    if (/\s/.test(c)) {
      out += " ";
      i++;
      continue;
    }
    pendingInline = false;
    if (c === "\u0000" || c === "&") out += BREAK;
    else if (c === "~" || c === "$" || c === "^" || c === "_") out += " ";
    else if (c === "-" && s[i + 1] === "-") {
      out += " – ";
      while (s[i] === "-") i++;
      continue;
    } else if ((c === "`" || c === "'") && s[i + 1] === c) {
      out += '"';
      i += 2;
      continue;
    } else out += c;
    i++;
  }
  return finish(out);
}

/** Markdown (a cover letter) → plain text segments: paragraphs, headings and list items. */
export function markdownToSegments(md: string): string[] {
  const lines = md
    .replace(/\r\n?/g, "\n")
    .replace(/```[^]*?```/g, "\n\n")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>\n]+>/g, " ")
    .split("\n");

  let out = "";
  for (const raw of lines) {
    const line = raw.replace(/^\s*>\s?/, "");
    const heading = /^\s{0,3}#{1,6}\s+(.*)$/.exec(line);
    const item = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (line.trim() === "") out += BREAK; // paragraph end
    else if (heading) out += `${BREAK}${heading[1]}${BREAK}`;
    else if (item) out += `${BREAK}${item[1]} `;
    else out += `${line} `; // a single line break inside a paragraph is a space
  }
  const text = out
    .replace(/(\*\*|__|\*|`)/g, "")
    .replace(/(^|\s)_(\S)/g, "$1$2")
    .replace(/(\S)_(\s|$)/g, "$1$2");
  return finish(text);
}
