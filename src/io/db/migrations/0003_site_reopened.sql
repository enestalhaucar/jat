-- 0003_site_reopened: site_events accepts type 'reopened' (RULES §9: the owner solved the CAPTCHA in
-- Chrome and opens the site again for today). Only the dashboard writes it.
--
-- SQLite cannot change a CHECK in place, so the table is rebuilt with the same columns, ids and
-- index. No table references site_events and migrate() runs this file in one transaction: it
-- either happens completely or not at all.

CREATE TABLE site_events_new (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  profile    TEXT    NOT NULL,
  site       TEXT    NOT NULL,
  type       TEXT    NOT NULL CHECK (type IN ('captcha', 'error', 'block', 'ok', 'reopened')),
  detail     TEXT,
  run_id     INTEGER REFERENCES runs (id) ON DELETE RESTRICT,
  created_at TEXT    NOT NULL CHECK (created_at GLOB '????-??-??T??:??:??.???Z')
) STRICT;

INSERT INTO site_events_new (id, profile, site, type, detail, run_id, created_at)
SELECT id, profile, site, type, detail, run_id, created_at FROM site_events ORDER BY id;

DROP TABLE site_events;
ALTER TABLE site_events_new RENAME TO site_events;

CREATE INDEX site_events_profile_site_created ON site_events (profile, site, created_at);
