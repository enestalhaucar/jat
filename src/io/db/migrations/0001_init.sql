-- 0001_init: baseline. Only the migration ledger; feature tables start in 0002_core (P5a).
-- migrate.ts creates this table before reading it (bootstrap); the DDL here is identical
-- and idempotent so the file stays the single readable definition.
CREATE TABLE IF NOT EXISTS schema_migrations (
  version    INTEGER PRIMARY KEY,
  name       TEXT    NOT NULL,
  applied_at TEXT    NOT NULL
);
