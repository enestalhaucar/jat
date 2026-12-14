import { fromJson, iso, str, toJson, type Db } from "./shared";

export interface KvEntry<T> {
  value: T;
  updatedAt: string;
}

/** Small per-profile cache (e.g. the last preflight result the dashboard shows). */
export function kvGet<T = unknown>(db: Db, profile: string, key: string): KvEntry<T> | undefined {
  const row = db.prepare("SELECT value_json, updated_at FROM kv WHERE profile = ? AND key = ?").get(profile, key);
  return row ? { value: fromJson<T>(row.value_json!), updatedAt: str(row, "updated_at") } : undefined;
}

export function kvSet(db: Db, profile: string, key: string, value: unknown, now: Date = new Date()): void {
  if (value === undefined) throw new Error(`kvSet(${key}): undefined is not storable; use kvDelete`);
  db.prepare(
    `INSERT INTO kv (profile, key, value_json, updated_at) VALUES (:profile, :key, :value, :at)
     ON CONFLICT (profile, key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
  ).run({ profile, key, value: toJson(value), at: iso(now) });
}

export function kvDelete(db: Db, profile: string, key: string): boolean {
  const res = db.prepare("DELETE FROM kv WHERE profile = ? AND key = ?").run(profile, key);
  return Number(res.changes) > 0;
}
