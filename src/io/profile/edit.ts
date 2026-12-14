import { type Document, isCollection, isMap, isScalar, isSeq, type Node, type YAMLMap, YAMLSeq } from "yaml";
import { ProfileError } from "@/io/profile/errors";

/** Mutations used by the CLI and the dashboard. Each one edits a yaml Document in place. */

export type PathSegment = string | number;

const FORBIDDEN_SEGMENTS = new Set(["__proto__", "prototype", "constructor"]);

/** "salary.USD.net" → ["salary","USD","net"]; digit-only segments are sequence indexes. */
export function parsePath(raw: string): PathSegment[] {
  const segments = raw.split(".");
  if (raw.trim() === "" || segments.some((s) => !/^[A-Za-z0-9_]+$/.test(s) || FORBIDDEN_SEGMENTS.has(s))) {
    throw new ProfileError("INVALID_PATH", `invalid path ${JSON.stringify(raw)}: use dot-separated keys, e.g. salary.USD.net`);
  }
  return segments.map((s) => (/^\d+$/.test(s) ? Number(s) : s));
}

/** CLI --value: JSON when it parses (numbers, booleans, arrays, objects, quoted strings), else the raw string. */
export function parseCliValue(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
}

function isScalarValue(v: unknown): v is string | number | boolean | null {
  return v === null || ["string", "number", "boolean"].includes(typeof v);
}

/**
 * Sets the value at path. An existing scalar node is updated in place (keeps its comment and quote
 * style); a replaced collection keeps its flow/block style and comments.
 */
export function setAtPath(doc: Document, path: PathSegment[], value: unknown): void {
  const prev = doc.getIn(path, true) as Node | undefined;
  if (isScalar(prev) && isScalarValue(value)) {
    if (typeof prev.value !== typeof value) prev.type = undefined;
    prev.value = value;
    return;
  }
  const node = doc.createNode(value) as Node;
  if (prev && isCollection(prev) && isCollection(node)) node.flow = prev.flow;
  if (prev && (isCollection(node) || isScalar(node))) {
    node.comment = prev.comment;
    node.commentBefore = prev.commentBefore;
    node.spaceBefore = prev.spaceBefore;
  }
  doc.setIn(path, node);
}

/**
 * Case, diacritic and whitespace insensitive key for duplicate checks: "İSTANBUL " = "istanbul",
 * "Intern" = "intern" (Turkish dotted/dotless i folded to i).
 */
export function foldText(s: string): string {
  return s
    .normalize("NFKC")
    .replace(/[İIı]/g, "i")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Question key: foldText plus surrounding quotes and trailing punctuation ignored. */
export function normalizeQuestion(q: string): string {
  return foldText(q)
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, "")
    .replace(/[\s?？.:!]+$/u, "")
    .trim();
}

/** The sequence under a top-level key, created (or replacing an empty value) when missing. */
function topLevelSeq(doc: Document, key: string, blockWhenEmpty: boolean): YAMLSeq {
  const node = doc.get(key, true) as Node | undefined;
  if (isSeq(node)) {
    if (blockWhenEmpty && node.items.length === 0) node.flow = false;
    return node;
  }
  if (node === undefined || (isScalar(node) && (node.value === null || node.value === ""))) {
    const seq = new YAMLSeq(doc.schema);
    seq.flow = !blockWhenEmpty;
    if (node) seq.comment = node.comment;
    doc.set(key, seq);
    return seq;
  }
  throw new ProfileError("VALIDATION_FAILED", `${key} must be a list`, { issues: [{ path: key, message: "Expected array" }] });
}

function itemString(item: unknown): string | undefined {
  const v = isScalar(item) ? item.value : item;
  return typeof v === "string" ? v : undefined;
}

function mapString(item: unknown, key: string): string | undefined {
  if (!isMap(item)) return undefined;
  return itemString((item as YAMLMap).get(key, true));
}

export type AddStatus = "added" | "exists";
export type RemoveStatus = "removed" | "absent";

/** Adds a string to a top-level list (blacklist companies / keywords). Duplicates by foldText. */
export function addToStringList(doc: Document, key: string, value: string): AddStatus {
  const seq = topLevelSeq(doc, key, false);
  const k = foldText(value);
  if (seq.items.some((item) => itemString(item) !== undefined && foldText(itemString(item)!) === k)) return "exists";
  seq.add(doc.createNode(value));
  return "added";
}

export function removeFromStringList(doc: Document, key: string, value: string): RemoveStatus {
  const node = doc.get(key, true);
  if (!isSeq(node)) return "absent";
  const k = foldText(value);
  const before = node.items.length;
  node.items = node.items.filter((item) => itemString(item) === undefined || foldText(itemString(item)!) !== k);
  return node.items.length === before ? "absent" : "removed";
}

/** Adds {url, reason} to blacklist jobs; an existing url is left alone. */
export function addJob(doc: Document, url: string, reason: string): AddStatus {
  const seq = topLevelSeq(doc, "jobs", true);
  if (seq.items.some((item) => mapString(item, "url") === url)) return "exists";
  seq.add(doc.createNode({ url, reason }));
  return "added";
}

export function removeJob(doc: Document, url: string): RemoveStatus {
  const node = doc.get("jobs", true);
  if (!isSeq(node)) return "absent";
  const before = node.items.length;
  node.items = node.items.filter((item) => mapString(item, "url") !== url);
  return node.items.length === before ? "absent" : "removed";
}

export type UpsertStatus = "added" | "updated" | "unchanged";

/** answers.yaml custom[]: same normalized question → answer replaced; otherwise appended. */
export function upsertCustomAnswer(doc: Document, question: string, answer: string): UpsertStatus {
  const seq = topLevelSeq(doc, "custom", true);
  const k = normalizeQuestion(question);
  let status: UpsertStatus | undefined;
  for (const item of seq.items) {
    const q = mapString(item, "question");
    if (q === undefined || normalizeQuestion(q) !== k) continue;
    const map = item as YAMLMap;
    if (status === undefined) {
      const current = map.get("answer", true);
      if (itemString(current) === answer) status = "unchanged";
      else {
        if (isScalar(current)) current.value = answer;
        else map.set("answer", answer);
        status = "updated";
      }
    }
  }
  if (status) return status;
  seq.add(doc.createNode({ question, answer }));
  return "added";
}
