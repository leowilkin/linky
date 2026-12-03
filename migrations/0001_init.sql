-- Mirrors the Rails/Postgres schema (db/schema.rb, version 2025_11_02_142647).
-- Timestamps are ISO-8601 UTC strings; booleans are 0/1.

CREATE TABLE links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  short_name TEXT NOT NULL,
  url TEXT NOT NULL,
  params_url TEXT,
  clicks INTEGER NOT NULL DEFAULT 0,
  authenticated_only INTEGER NOT NULL DEFAULT 0,
  domain TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Rails only enforced this in the model; a NULL domain means "all domains".
CREATE UNIQUE INDEX index_links_on_short_name_and_domain
  ON links (short_name, COALESCE(domain, ''));

CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT,
  name TEXT,
  provider TEXT,
  uid TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX index_users_on_email ON users (email);
CREATE UNIQUE INDEX index_users_on_provider_and_uid ON users (provider, uid);

CREATE TABLE settings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL,
  value TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX index_settings_on_key ON settings (key);
