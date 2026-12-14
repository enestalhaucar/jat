import type { DatabaseSync, SQLInputValue, SQLOutputValue } from "node:sqlite";

export type Db = DatabaseSync;
export type Row = Record<string, SQLOutputValue>;

/** The single timestamp format stored in the database (UTC, milliseconds, `Z`). */
export function iso(at: Date = new Date()): string {
  if (Number.isNaN(at.getTime())) throw new Error("Invalid Date passed to the repository");
  return at.toISOString();
}

export function isoOrNull(at: Date | null | undefined): string | null {
  return at == null ? null : iso(at);
}

export function toJson(value: unknown): string {
  return JSON.stringify(value);
}

export function toJsonOrNull(value: unknown): string | null {
  return value === undefined || value === null ? null : JSON.stringify(value);
}

export function fromJson<T>(text: SQLOutputValue): T {
  if (typeof text !== "string") throw new Error(`Expected JSON text, got ${typeof text}`);
  return JSON.parse(text) as T;
}

export function fromJsonOrNull<T>(text: SQLOutputValue | undefined): T | null {
  return text === null || text === undefined ? null : fromJson<T>(text);
}

export function str(row: Row, col: string): string {
  const v = row[col];
  if (typeof v !== "string") throw new Error(`Column ${col}: expected text, got ${v === null ? "null" : typeof v}`);
  return v;
}

export function strOrNull(row: Row, col: string): string | null {
  const v = row[col];
  if (v === null || v === undefined) return null;
  if (typeof v !== "string") throw new Error(`Column ${col}: expected text, got ${typeof v}`);
  return v;
}

export function num(row: Row, col: string): number {
  const v = row[col];
  if (typeof v === "bigint") return Number(v);
  if (typeof v !== "number") throw new Error(`Column ${col}: expected number, got ${v === null ? "null" : typeof v}`);
  return v;
}

export function numOrNull(row: Row, col: string): number | null {
  const v = row[col];
  if (v === null || v === undefined) return null;
  return num(row, col);
}

/** Row id of the last INSERT, as a plain number. */
export function insertedId(result: { lastInsertRowid: number | bigint }): number {
  return Number(result.lastInsertRowid);
}

/**
 * Runs `fn` atomically. Outside a transaction it opens BEGIN IMMEDIATE (takes the write lock
 * up front, so WAL readers never hit SQLITE_BUSY on upgrade); inside one it uses a savepoint,
 * so repository functions compose inside a caller's transaction.
 */
const depth = new WeakMap<Db, number>();
let savepointSeq = 0;

export function tx<T>(db: Db, fn: () => T): T {
  const nested = (db.isTransaction as boolean | undefined) ?? (depth.get(db) ?? 0) > 0;
  const name = `jat_sp_${++savepointSeq}`;
  db.exec(nested ? `SAVEPOINT ${name}` : "BEGIN IMMEDIATE");
  depth.set(db, (depth.get(db) ?? 0) + 1);
  try {
    const result = fn();
    db.exec(nested ? `RELEASE ${name}` : "COMMIT");
    return result;
  } catch (err) {
    try {
      db.exec(nested ? `ROLLBACK TO ${name}; RELEASE ${name}` : "ROLLBACK");
    } catch {
      // SQLite may already have rolled back on its own; the original error matters more.
    }
    throw err;
  } finally {
    depth.set(db, (depth.get(db) ?? 1) - 1);
  }
}

/** SQLite extended result codes we care about. */
const SQLITE_CONSTRAINT_UNIQUE = 2067;
const SQLITE_CONSTRAINT_PRIMARYKEY = 1555;
const SQLITE_CONSTRAINT_FOREIGNKEY = 787;
const SQLITE_CONSTRAINT_CHECK = 275;
const SQLITE_CONSTRAINT_TRIGGER = 1811;

function errcode(err: unknown): number | undefined {
  return typeof err === "object" && err !== null && "errcode" in err && typeof err.errcode === "number"
    ? err.errcode
    : undefined;
}

/** True for a UNIQUE / PRIMARY KEY violation (e.g. a duplicate dedupe_key or message_id). */
export function isUniqueViolation(err: unknown): boolean {
  const code = errcode(err);
  return code === SQLITE_CONSTRAINT_UNIQUE || code === SQLITE_CONSTRAINT_PRIMARYKEY;
}

/** Covers both a bad reference on insert (787) and ON DELETE RESTRICT, which SQLite reports as 1811. */
export function isForeignKeyViolation(err: unknown): boolean {
  const code = errcode(err);
  if (code === SQLITE_CONSTRAINT_FOREIGNKEY) return true;
  return code === SQLITE_CONSTRAINT_TRIGGER && err instanceof Error && err.message.includes("FOREIGN KEY");
}

export function isCheckViolation(err: unknown): boolean {
  return errcode(err) === SQLITE_CONSTRAINT_CHECK;
}

/**
 * Builds `SET a = :a, b = :b` from the defined keys of a patch. Column names come from the
 * caller's whitelist, never from user input; values are bound.
 */
export function buildSet(
  patch: Record<string, SQLInputValue | undefined>,
): { sql: string; params: Record<string, SQLInputValue> } {
  const params: Record<string, SQLInputValue> = {};
  const parts: string[] = [];
  for (const [col, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    parts.push(`${col} = :${col}`);
    params[col] = value;
  }
  return { sql: parts.join(", "), params };
}

/** Thrown when an optimistic update finds the row changed by someone else. */
export class StaleWriteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StaleWriteError";
  }
}
