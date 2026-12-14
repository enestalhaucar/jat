// Test-only helper: a migrated database in a fresh temp directory (JAT_DB points at it).
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDb } from "@/io/db/client";
import { migrate } from "@/io/db/migrate";
import type { Db } from "./shared";

export interface TempDb {
  db: Db;
  file: string;
  cleanup: () => void;
}

export function openTempDb(): TempDb {
  const dir = mkdtempSync(path.join(os.tmpdir(), "jat-repo-"));
  const file = path.join(dir, "jat.db");
  process.env.JAT_DB = file;
  const db = openDb(file);
  migrate(db);
  return {
    db,
    file,
    cleanup: () => {
      if (db.isOpen) db.close();
      delete process.env.JAT_DB;
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
