import { isDeepStrictEqual } from "node:util";
import { Document, isMap, isScalar, isSeq, type Pair, parseDocument, Scalar, YAMLMap } from "yaml";

/**
 * Serializes an edited YAML Document back to text while touching as little of the original text as
 * possible.
 *
 * The yaml library keeps comments and key order through Document.toString(), but it re-formats:
 * inline comment alignment collapses, a comment after `key:` moves to the next line, flow
 * collections get re-padded. Hand-edited profile files should not churn on every save, so:
 *
 * 1. Walk the original (freshly parsed) and the edited document side by side. Where only scalar
 *    values changed, or a single-line flow collection / scalar was replaced, produce a text patch
 *    over the original source range of that node.
 * 2. Apply the patches and re-parse. If the result has the same data as the edited document, use it.
 * 3. Otherwise (structural change in block style, comments inside a flow collection, anything
 *    unexpected) fall back to Document.toString(), which still preserves comments and key order.
 */

interface Patch {
  start: number;
  end: number;
  text: string;
}

type AnyNode = unknown;

/** Closest to the hand-written example files: no wrapping, `[a, b]`, new strings double-quoted. */
const TO_STRING = {
  lineWidth: 0,
  flowCollectionPadding: false,
  defaultStringType: "QUOTE_DOUBLE",
  defaultKeyType: "PLAIN",
} as const;

const PLAIN_SAFE = /^[\p{L}\p{N}][\p{L}\p{N} ._@/+-]*$/u;
const PLAIN_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;

function keyOf(key: AnyNode): unknown {
  return isScalar(key) ? key.value : key;
}

function renderString(value: string, style: string | undefined): string {
  if (style === Scalar.PLAIN && PLAIN_SAFE.test(value) && parseDocument(value).toJS() === value) return value;
  if (style === Scalar.QUOTE_SINGLE && !/[\n\r]/.test(value)) return `'${value.replace(/'/g, "''")}'`;
  return JSON.stringify(value);
}

function renderScalarValue(value: unknown, style: string | undefined): string | null {
  if (value === null || value === undefined) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : null;
  if (typeof value === "string") return renderString(value, style);
  return null;
}

/** One-line flow rendering in the style of profiles/example: `[a, b]`, `{ k: v }`. */
function renderFlow(node: AnyNode): string | null {
  if (isScalar(node)) return renderScalarValue(node.value, typeof node.type === "string" ? node.type : Scalar.QUOTE_DOUBLE);
  if (isSeq(node)) {
    const parts = node.items.map(renderFlow);
    return parts.includes(null) ? null : `[${parts.join(", ")}]`;
  }
  if (isMap(node)) {
    const parts: string[] = [];
    for (const pair of node.items) {
      const k = keyOf(pair.key);
      const v = renderFlow(pair.value);
      if (typeof k !== "string" || v === null) return null;
      parts.push(`${PLAIN_KEY.test(k) ? k : JSON.stringify(k)}: ${v}`);
    }
    return parts.length === 0 ? "{}" : `{ ${parts.join(", ")} }`;
  }
  // plain JS values that were set without a Node wrapper
  if (node === null || ["string", "number", "boolean"].includes(typeof node)) return renderScalarValue(node, Scalar.QUOTE_DOUBLE);
  return null;
}

function rangeOf(node: AnyNode): [number, number] | null {
  const r = (node as { range?: [number, number, number] | null }).range;
  return r ? [r[0], r[1]] : null;
}

/** Replace the whole orig node with a one-line flow rendering of next, if that is safe. */
function replaceWhole(orig: AnyNode, next: AnyNode, src: string): Patch[] | null {
  const range = rangeOf(orig);
  if (!range) return null;
  const isFlowLike = isScalar(orig)
    ? orig.type === Scalar.PLAIN || orig.type === Scalar.QUOTE_DOUBLE || orig.type === Scalar.QUOTE_SINGLE
    : (isSeq(orig) || isMap(orig)) && orig.flow === true;
  if (!isFlowLike) return null;
  // The edited node asks for block style (e.g. the first job appended to `jobs: []`).
  if ((isSeq(next) || isMap(next)) && next.flow === false) return null;
  const original = src.slice(range[0], range[1]);
  if (/[\n\r#]/.test(original)) return null;
  const text = renderFlow(next);
  if (text === null) return null;
  return text === original ? [] : [{ start: range[0], end: range[1], text }];
}

function diff(orig: AnyNode, next: AnyNode, src: string): Patch[] | null {
  if (isScalar(orig) && isScalar(next)) {
    if (Object.is(orig.value, next.value)) return [];
    return replaceWhole(orig, next, src);
  }
  if (isMap(orig) && isMap(next)) {
    if (orig.items.length === next.items.length && orig.items.every((p, i) => Object.is(keyOf(p.key), keyOf(next.items[i]!.key)))) {
      const out: Patch[] = [];
      for (let i = 0; i < orig.items.length; i++) {
        const sub = diff(orig.items[i]!.value, next.items[i]!.value, src);
        if (sub === null) return null;
        out.push(...sub);
      }
      return out;
    }
    return replaceWhole(orig, next, src);
  }
  if (isSeq(orig) && isSeq(next)) {
    if (orig.items.length === next.items.length) {
      const out: Patch[] = [];
      for (let i = 0; i < orig.items.length; i++) {
        const sub = diff(orig.items[i], next.items[i], src);
        if (sub === null) return null;
        out.push(...sub);
      }
      return out;
    }
    return replaceWhole(orig, next, src);
  }
  return replaceWhole(orig, next, src);
}

function renderPair(pair: Pair): string {
  const map = new YAMLMap();
  map.items.push(pair);
  const doc = new Document();
  doc.contents = map;
  return doc.toString(TO_STRING);
}

/**
 * Re-renders one top-level `key: value` entry with the yaml stringifier and splices it over the
 * original entry. Used when a block value changed shape (an item appended to a block list), so the
 * rest of the file keeps its exact formatting.
 */
function renderTopLevelPair(origPair: Pair, nextPair: Pair, src: string): Patch[] | null {
  const keyRange = rangeOf(origPair.key);
  const valueRange = (origPair.value as { range?: [number, number, number] | null } | null)?.range;
  if (!keyRange || !valueRange) return null;
  const start = keyRange[0];
  // A block collection ends at its last item; comments after it (which the parser may attribute to
  // either neighbour) stay in the untouched source. A one-line value is replaced with its inline comment.
  const origBlock = (isSeq(origPair.value) || isMap(origPair.value)) && !origPair.value.flow;
  const end = origBlock ? valueRange[1] : valueRange[2];
  type Commented = { commentBefore?: string | null; comment?: string | null; spaceBefore?: boolean };
  const key = (nextPair.key && typeof nextPair.key === "object" ? nextPair.key : null) as Commented | null;
  const value = (nextPair.value && typeof nextPair.value === "object" ? nextPair.value : null) as Commented | null;
  const savedKey = key ? { commentBefore: key.commentBefore, spaceBefore: key.spaceBefore } : null;
  const savedValue = value ? { comment: value.comment } : null;
  let text: string;
  try {
    // Comments above the key stay in the untouched source before `start`; do not render them twice.
    if (key) {
      key.commentBefore = undefined;
      key.spaceBefore = false;
    }
    if (value && origBlock) value.comment = undefined;
    text = renderPair(nextPair);
  } finally {
    if (key && savedKey) Object.assign(key, savedKey);
    if (value && savedValue) Object.assign(value, savedValue);
  }
  const trailing = /\s*$/.exec(src.slice(start, end))?.[0] ?? "";
  return [{ start, end, text: text.trimEnd() + trailing }];
}

function diffTopLevel(orig: AnyNode, next: AnyNode, src: string): Patch[] | null {
  if (!isMap(orig) || !isMap(next) || orig.flow) return diff(orig, next, src);
  if (orig.items.length > next.items.length || !orig.items.every((p, i) => Object.is(keyOf(p.key), keyOf(next.items[i]!.key)))) {
    return null;
  }
  const out: Patch[] = [];
  for (let i = 0; i < orig.items.length; i++) {
    const op = orig.items[i]! as Pair;
    const np = next.items[i]! as Pair;
    const sub = diff(op.value, np.value, src) ?? renderTopLevelPair(op, np, src);
    if (sub === null) return null;
    out.push(...sub);
  }
  // Keys a profile from an older version does not have yet: written below everything else.
  const added = next.items.slice(orig.items.length) as Pair[];
  if (added.length > 0) {
    const gap = src.endsWith("\n") ? "\n" : "\n\n";
    out.push({ start: src.length, end: src.length, text: gap + added.map(renderPair).join("") });
  }
  return out;
}

function applyPatches(src: string, patches: Patch[]): string {
  let out = src;
  for (const p of [...patches].sort((a, b) => b.start - a.start)) out = out.slice(0, p.start) + p.text + out.slice(p.end);
  return out;
}

function sameData(text: string, expected: unknown): boolean {
  const doc = parseDocument(text);
  return doc.errors.length === 0 && doc.warnings.length === 0 && isDeepStrictEqual(doc.toJS(), expected);
}

/** Text for `edited`, which was produced by mutating a Document parsed from `originalText`. */
export function renderEdited(originalText: string, edited: Document): string {
  const expected = edited.toJS();
  const orig = parseDocument(originalText);
  if (orig.errors.length === 0) {
    const patches = diffTopLevel(orig.contents, edited.contents, originalText);
    if (patches) {
      const patched = applyPatches(originalText, patches);
      if (sameData(patched, expected)) return patched;
    }
  }
  const full = edited.toString(TO_STRING);
  if (!sameData(full, expected)) throw new Error("YAML serialization does not round-trip; refusing to write");
  return full;
}
