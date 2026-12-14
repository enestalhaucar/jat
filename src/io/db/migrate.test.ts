import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeAllDbs, getDb, openDb } from "@/io/db/client";
import { currentVersion, loadMigrations, migrate, type Migration } from "@/io/db/migrate";

let tmp: string;

beforeEach(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "jat-migrate-"));
  process.env.JAT_DB = path.join(tmp, "jat.db");
});

afterEach(() => {
  closeAllDbs();
  delete process.env.JAT_DB;
  rmSync(tmp, { recursive: true, force: true });
});

describe("migrate", () => {
  it("applies the bundled migrations once and is idempotent", () => {
    const db = openDb();
    const files = loadMigrations();
    expect(files[0]).toMatchObject({ version: 1, name: "init" });

    const first = migrate(db);
    expect(first.applied).toEqual(files.map((m) => m.version));
    expect(first.version).toBe(files.at(-1)!.version);

    const second = migrate(db);
    expect(second.applied).toEqual([]);
    expect(second.version).toBe(first.version);

    const rows = db.prepare("SELECT COUNT(*) AS n FROM schema_migrations").get() as { n: number };
    expect(rows.n).toBe(files.length);
    db.close();

    // A fresh connection to the same file sees the same version and applies nothing.
    const again = openDb();
    expect(migrate(again).applied).toEqual([]);
    again.close();
  });

  it("reports version 0 for an empty database", () => {
    const db = openDb();
    expect(currentVersion(db)).toBe(0);
    db.close();
  });

  it("applies only pending migrations and rolls back a failing one", () => {
    const db = openDb();
    const base: Migration[] = [{ version: 1, name: "init", sql: "CREATE TABLE a (id INTEGER PRIMARY KEY);" }];
    expect(migrate(db, base).version).toBe(1);

    const broken: Migration[] = [
      ...base,
      { version: 2, name: "broken", sql: "CREATE TABLE b (id INTEGER); CREATE TABLE a (id INTEGER);" },
    ];
    expect(() => migrate(db, broken)).toThrow();
    expect(currentVersion(db)).toBe(1);
    const b = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'b'").get();
    expect(b).toBeUndefined();

    const fixed: Migration[] = [...base, { version: 2, name: "fixed", sql: "CREATE TABLE b (id INTEGER);" }];
    expect(migrate(db, fixed).applied).toEqual([2]);
    db.close();
  });

  it("sets WAL, busy_timeout and foreign_keys on every connection", () => {
    const db = openDb();
    expect(db.prepare("PRAGMA journal_mode").get()).toEqual({ journal_mode: "wal" });
    expect(db.prepare("PRAGMA busy_timeout").get()).toEqual({ timeout: 5000 });
    expect(db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
    db.close();
  });

  it("getDb opens JAT_DB migrated and caches the connection", () => {
    const db = getDb();
    expect(currentVersion(db)).toBe(loadMigrations().at(-1)!.version);
    expect(getDb()).toBe(db);
  });
});
