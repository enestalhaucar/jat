import type { Argument, Command, Option } from "commander";

/**
 * Reads `jat` commands out of the product skills (.claude/skills/jat-*) and checks them against the
 * real commander program, so a renamed command or option fails the suite instead of a daily run.
 * Used only by cli-refs.test.ts.
 */

export interface CommandRef {
  /** Line number of the fence line or inline span. */
  line: number;
  /** The text after `pnpm -s jat`. */
  text: string;
  /** Fenced commands are copied and run as they are: they must be complete. Inline spans may be partial. */
  complete: boolean;
}

export interface CodeSpan {
  line: number;
  text: string;
}

const PREFIX = "pnpm -s jat";

interface Split {
  fenced: CodeSpan[];
  inline: CodeSpan[];
}

/** Lines inside ``` fences (continuations joined) and inline `code` spans. */
export function codeOf(markdown: string): Split {
  const out: Split = { fenced: [], inline: [] };
  let inFence = false;
  let pending: CodeSpan | null = null;
  markdown.split("\n").forEach((raw, i) => {
    const line = i + 1;
    if (/^\s*```/.test(raw)) {
      inFence = !inFence;
      pending = null;
      return;
    }
    if (inFence) {
      const continued = raw.endsWith("\\");
      const text = continued ? raw.slice(0, -1) : raw;
      if (pending) pending.text += ` ${text.trim()}`;
      else out.fenced.push((pending = { line, text: text.trim() }));
      if (!continued) pending = null;
      return;
    }
    for (const m of raw.matchAll(/`([^`]+)`/g)) out.inline.push({ line, text: m[1]!.trim() });
  });
  return out;
}

/** `topLevel`: command names; an inline span such as `run end --reason limit` is a reference too. */
export function commandRefs(markdown: string, topLevel: readonly string[]): CommandRef[] {
  const { fenced, inline } = codeOf(markdown);
  const refs: CommandRef[] = [];
  for (const { line, text } of fenced) {
    if (text.startsWith(`${PREFIX} `)) refs.push({ line, text: text.slice(PREFIX.length).trim(), complete: true });
  }
  for (const { line, text } of inline) {
    if (text.startsWith(`${PREFIX} `)) {
      const rest = text.slice(PREFIX.length).trim();
      if (rest !== "…") refs.push({ line, text: rest, complete: false });
    } else if (topLevel.includes(text.split(/\s/, 1)[0]!)) {
      refs.push({ line, text, complete: false });
    }
  }
  return refs;
}

const PLACEHOLDER = "<…>";

/** Shell words; a `<placeholder with spaces>` is one word. Throws on a double quote or an open quote. */
export function words(text: string): string[] {
  const out: string[] = [];
  let word: string | null = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === "'") {
      const end = text.indexOf("'", i + 1);
      if (end < 0) throw new Error("unclosed single quote");
      word = (word ?? "") + text.slice(i + 1, end);
      i = end;
    } else if (c === '"' || c === "$") {
      // Values come from web pages: inside double quotes the shell would run $(…) and backticks.
      throw new Error(`${c} outside single quotes`);
    } else if (c === "\\") {
      word = (word ?? "") + (text[++i] ?? "");
    } else if (c === "<") {
      const end = text.indexOf(">", i);
      if (end < 0) throw new Error("unclosed <placeholder>");
      word = (word ?? "") + PLACEHOLDER;
      i = end;
    } else if (/\s/.test(c)) {
      if (word !== null) out.push(word);
      word = null;
    } else {
      word = (word ?? "") + c;
    }
  }
  if (word !== null) out.push(word);
  return out;
}

const isPlaceholder = (value: string) => value.includes("<") || value === "…";

/** Why a reference does not match the CLI; null when it does. */
export function problemOf(program: Command, ref: CommandRef): string | null {
  let tokens: string[];
  try {
    tokens = words(ref.text);
  } catch (err) {
    return (err as Error).message;
  }

  let cmd = program;
  while (tokens.length > 0 && cmd.commands.length > 0) {
    const next = cmd.commands.find((c) => c.name() === tokens[0]);
    if (!next) return `unknown command "${[cmd.name(), tokens[0]].join(" ")}"`;
    cmd = next;
    tokens = tokens.slice(1);
  }
  if (cmd.commands.length > 0) return ref.complete ? `"${cmd.name()}" needs a subcommand` : null;

  const given = new Set<Option>();
  const positional: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (!token.startsWith("--")) {
      positional.push(token);
      continue;
    }
    const option = cmd.options.find((o) => o.long === token);
    if (!option) return `"${cmd.name()}" has no option ${token}`;
    given.add(option);
    if (option.isBoolean()) continue;
    const value = tokens[++i];
    if (value === undefined || value.startsWith("--")) {
      if (ref.complete) return `${token} needs a value`;
      i--;
      continue;
    }
    if (option.argChoices && !isPlaceholder(value) && !option.argChoices.includes(value)) {
      return `${token} ${value} is not one of ${option.argChoices.join(", ")}`;
    }
  }
  const args: readonly Argument[] = cmd.registeredArguments;
  if (positional.length > args.length) return `too many arguments: ${positional.join(" ")}`;
  if (ref.complete) {
    if (positional.length < args.filter((a) => a.required).length) return "missing argument";
    const missing = cmd.options.filter((o) => o.mandatory && !given.has(o));
    if (missing.length > 0) return `missing ${missing.map((o) => o.long).join(", ")}`;
  }
  return null;
}

/** Values given to one option across a reference, e.g. `--status blocked,queued`. */
export function optionValues(ref: CommandRef, long: string): string[] {
  const tokens = words(ref.text);
  return tokens.flatMap((t, i) => (t === long && tokens[i + 1] ? [tokens[i + 1]!] : []));
}
