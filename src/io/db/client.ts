import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { dbPath } from "@/io/paths";
import { migrate } from "@/io/db/migrate";

export type Db = DatabaseSync;

/** Opens a connection with the pragmas every JAT connection needs. Does not migrate. */
export function openDb(file: string = dbPath()): Db {
  if (file !== ":memory:") mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA foreign_keys = ON;");
  return db;
}

// Cached on globalThis so Next dev HMR does not leak a connection per reload.
const cache = globalThis as typeof globalThis & { __jatDb?: Map<string, Db> };

/** Process-wide connection for the current JAT_DB, migrated on first use. */
export function getDb(): Db {
  const file = dbPath();
  cache.__jatDb ??= new Map();
  let db = cache.__jatDb.get(file);
  if (!db) {
    db = openDb(file);
    migrate(db);
    cache.__jatDb.set(file, db);
  }
  return db;
}

/** Closes cached connections (tests, CLI shutdown). */
export function closeAllDbs(): void {
  for (const db of cache.__jatDb?.values() ?? []) db.close();
  cache.__jatDb?.clear();
}
