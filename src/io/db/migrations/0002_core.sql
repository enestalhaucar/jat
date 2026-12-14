-- 0002_core: every entity JAT stores (P5a). Repository functions live in src/io/db/repo/.
--
-- Conventions
--   * Every row carries `profile`. Child rows reference their parent through (id, profile)
--     composite foreign keys, so a row can never point at another profile's record.
--   * Timestamps are ISO-8601 UTC strings exactly as Date#toISOString() writes them
--     ("2026-12-14T09:30:00.000Z"). One fixed format keeps string comparison equal to time
--     comparison; the CHECKs below refuse anything else.
--   * JSON columns are TEXT and must be valid JSON.
--   * Status, class and type values are ASCII ids; Turkish labels live in
--     src/io/db/status-values.ts. Allowed values are listed here, transitions are not:
--     the state machine is code (src/core/status.ts).
--   * Foreign keys: ON DELETE RESTRICT everywhere (records are evidence, RULES §1.6 / §13;
--     nothing in the MVP deletes them, so a stray delete must fail loudly). Only
--     evaluations cascade with their job, because they are derived and re-creatable.

CREATE TABLE jobs (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  profile          TEXT    NOT NULL,
  source_site      TEXT    NOT NULL,
  url              TEXT    NOT NULL,
  canonical_url    TEXT    NOT NULL,
  apply_url        TEXT,
  ats              TEXT,
  company          TEXT    NOT NULL,
  company_norm     TEXT    NOT NULL,
  title            TEXT    NOT NULL,
  title_norm       TEXT    NOT NULL,
  location         TEXT,
  location_norm    TEXT,
  remote_type      TEXT    CHECK (remote_type IN ('remote', 'hybrid', 'onsite')),
  posting_language TEXT,
  raw_text         TEXT,
  extracted_json   TEXT    CHECK (json_valid(extracted_json)),
  dedupe_key       TEXT    NOT NULL,
  discovered_at    TEXT    NOT NULL CHECK (discovered_at GLOB '????-??-??T??:??:??.???Z'),
  closed           INTEGER NOT NULL DEFAULT 0 CHECK (closed IN (0, 1)),
  UNIQUE (profile, dedupe_key),
  UNIQUE (profile, canonical_url),
  UNIQUE (id, profile)
) STRICT;

CREATE INDEX jobs_profile_apply_url ON jobs (profile, apply_url) WHERE apply_url IS NOT NULL;
CREATE INDEX jobs_profile_discovered ON jobs (profile, discovered_at);
CREATE INDEX jobs_profile_company ON jobs (profile, company_norm);

-- History is kept; the current evaluation of a job is the one with the highest id.
CREATE TABLE evaluations (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id            INTEGER NOT NULL,
  profile           TEXT    NOT NULL,
  decision          TEXT    NOT NULL CHECK (decision IN ('auto', 'queue', 'skip')),
  reason_codes_json TEXT    NOT NULL DEFAULT '[]' CHECK (json_valid(reason_codes_json)),
  score             INTEGER CHECK (score BETWEEN 0 AND 100),
  score_reasons     TEXT,
  filters_json      TEXT    CHECK (json_valid(filters_json)),
  created_at        TEXT    NOT NULL CHECK (created_at GLOB '????-??-??T??:??:??.???Z'),
  FOREIGN KEY (job_id, profile) REFERENCES jobs (id, profile) ON DELETE CASCADE
) STRICT;

CREATE INDEX evaluations_job ON evaluations (job_id, id);

-- One pipeline row per job (created when the job is found); status follows RULES §11.
CREATE TABLE applications (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id            INTEGER NOT NULL,
  profile           TEXT    NOT NULL,
  status            TEXT    NOT NULL CHECK (status IN (
                      'found', 'scored', 'skipped', 'queued', 'dry', 'applying', 'blocked',
                      'applied', 'seen', 'interview', 'offer', 'rejected', 'silent', 'suspicious')),
  status_reason     TEXT,
  mode              TEXT    NOT NULL DEFAULT 'real' CHECK (mode IN ('real', 'dry')),
  apply_site        TEXT,
  folder            TEXT,
  cv_tex_path       TEXT,
  cv_pdf_path       TEXT,
  cv_build_hash     TEXT,
  cover_path        TEXT,
  answers_json      TEXT    CHECK (json_valid(answers_json)),
  evidence_path     TEXT,
  queue_approved_at TEXT    CHECK (queue_approved_at GLOB '????-??-??T??:??:??.???Z'),
  queue_approved_by TEXT    CHECK (queue_approved_by = 'user'),
  submitted_at      TEXT    CHECK (submitted_at GLOB '????-??-??T??:??:??.???Z'),
  created_at        TEXT    NOT NULL CHECK (created_at GLOB '????-??-??T??:??:??.???Z'),
  updated_at        TEXT    NOT NULL CHECK (updated_at GLOB '????-??-??T??:??:??.???Z'),
  notes_json        TEXT    NOT NULL DEFAULT '[]' CHECK (json_valid(notes_json) AND json_type(notes_json) = 'array'),
  UNIQUE (profile, job_id),
  UNIQUE (id, profile),
  CHECK ((queue_approved_at IS NULL) = (queue_approved_by IS NULL)),
  FOREIGN KEY (job_id, profile) REFERENCES jobs (id, profile) ON DELETE RESTRICT
) STRICT;

CREATE INDEX applications_profile_status ON applications (profile, status, updated_at);
CREATE INDEX applications_profile_submitted ON applications (profile, submitted_at) WHERE submitted_at IS NOT NULL;
CREATE INDEX applications_profile_created ON applications (profile, created_at);

CREATE TABLE runs (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  profile          TEXT    NOT NULL,
  mode             TEXT    NOT NULL CHECK (mode IN ('real', 'dry')),
  started_at       TEXT    NOT NULL CHECK (started_at GLOB '????-??-??T??:??:??.???Z'),
  ended_at         TEXT    CHECK (ended_at GLOB '????-??-??T??:??:??.???Z'),
  end_reason       TEXT,
  max_applications INTEGER CHECK (max_applications >= 0),
  counts_json      TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(counts_json)),
  cursor_json      TEXT    CHECK (json_valid(cursor_json))
) STRICT;

CREATE INDEX runs_profile_started ON runs (profile, started_at);

CREATE TABLE emails (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  profile        TEXT    NOT NULL,
  uid            INTEGER,
  uidvalidity    INTEGER,
  message_id     TEXT    NOT NULL,
  from_addr      TEXT,
  from_domain    TEXT,
  subject        TEXT,
  received_at    TEXT    NOT NULL CHECK (received_at GLOB '????-??-??T??:??:??.???Z'),
  text           TEXT,
  class          TEXT    CHECK (class IN (
                   'received', 'rejected', 'interview', 'assessment', 'offer', 'verification', 'other')),
  confidence     REAL    CHECK (confidence BETWEEN 0 AND 1),
  application_id INTEGER,
  processed_at   TEXT    CHECK (processed_at GLOB '????-??-??T??:??:??.???Z'),
  note           TEXT,
  UNIQUE (profile, message_id),
  FOREIGN KEY (application_id, profile) REFERENCES applications (id, profile) ON DELETE RESTRICT
) STRICT;

CREATE INDEX emails_profile_received ON emails (profile, received_at);
CREATE INDEX emails_profile_unprocessed ON emails (profile, received_at) WHERE processed_at IS NULL;
CREATE INDEX emails_application ON emails (application_id) WHERE application_id IS NOT NULL;

CREATE TABLE status_events (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  application_id INTEGER NOT NULL,
  profile        TEXT    NOT NULL,
  from_status    TEXT    CHECK (from_status IN (
                   'found', 'scored', 'skipped', 'queued', 'dry', 'applying', 'blocked',
                   'applied', 'seen', 'interview', 'offer', 'rejected', 'silent', 'suspicious')),
  to_status      TEXT    NOT NULL CHECK (to_status IN (
                   'found', 'scored', 'skipped', 'queued', 'dry', 'applying', 'blocked',
                   'applied', 'seen', 'interview', 'offer', 'rejected', 'silent', 'suspicious')),
  reason         TEXT,
  by             TEXT    NOT NULL CHECK (by IN ('agent', 'user', 'mail', 'system')),
  email_id       INTEGER REFERENCES emails (id) ON DELETE RESTRICT,
  created_at     TEXT    NOT NULL CHECK (created_at GLOB '????-??-??T??:??:??.???Z'),
  FOREIGN KEY (application_id, profile) REFERENCES applications (id, profile) ON DELETE RESTRICT
) STRICT;

CREATE INDEX status_events_application ON status_events (application_id, id);
CREATE INDEX status_events_profile_to ON status_events (profile, to_status, created_at);

CREATE TABLE blocked_items (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  application_id INTEGER,
  job_id         INTEGER,
  profile        TEXT    NOT NULL,
  type           TEXT    NOT NULL CHECK (type IN (
                   'question', 'captcha', 'login', 'assessment', 'account', 'salary', 'cv', 'other')),
  text           TEXT,
  url            TEXT,
  resolved_at    TEXT    CHECK (resolved_at GLOB '????-??-??T??:??:??.???Z'),
  resolution     TEXT,
  created_at     TEXT    NOT NULL CHECK (created_at GLOB '????-??-??T??:??:??.???Z'),
  FOREIGN KEY (application_id, profile) REFERENCES applications (id, profile) ON DELETE RESTRICT,
  FOREIGN KEY (job_id, profile) REFERENCES jobs (id, profile) ON DELETE RESTRICT
) STRICT;

CREATE INDEX blocked_items_open ON blocked_items (profile, created_at) WHERE resolved_at IS NULL;
CREATE INDEX blocked_items_application ON blocked_items (application_id) WHERE application_id IS NOT NULL;

CREATE TABLE site_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  profile    TEXT    NOT NULL,
  site       TEXT    NOT NULL,
  type       TEXT    NOT NULL CHECK (type IN ('captcha', 'error', 'block', 'ok')),
  detail     TEXT,
  run_id     INTEGER REFERENCES runs (id) ON DELETE RESTRICT,
  created_at TEXT    NOT NULL CHECK (created_at GLOB '????-??-??T??:??:??.???Z')
) STRICT;

CREATE INDEX site_events_profile_site_created ON site_events (profile, site, created_at);

CREATE TABLE mail_sync (
  profile         TEXT PRIMARY KEY,
  uidvalidity     INTEGER,
  last_uid        INTEGER,
  last_synced_at  TEXT CHECK (last_synced_at GLOB '????-??-??T??:??:??.???Z'),
  last_test_ok_at TEXT CHECK (last_test_ok_at GLOB '????-??-??T??:??:??.???Z'),
  last_error      TEXT
) STRICT;

CREATE TABLE kv (
  profile    TEXT NOT NULL,
  key        TEXT NOT NULL,
  value_json TEXT NOT NULL CHECK (json_valid(value_json)),
  updated_at TEXT NOT NULL CHECK (updated_at GLOB '????-??-??T??:??:??.???Z'),
  PRIMARY KEY (profile, key)
) STRICT;
