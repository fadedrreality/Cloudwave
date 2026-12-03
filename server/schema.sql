-- Cloudwave server database (Cloudflare D1 / SQLite).
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,            -- Discord user id
  username TEXT NOT NULL,
  display_name TEXT,
  avatar TEXT,                    -- Discord avatar hash
  created INTEGER NOT NULL,
  banned INTEGER NOT NULL DEFAULT 0
);

-- Sign-in in progress (deleted once used or after 10 minutes).
CREATE TABLE IF NOT EXISTS logins (
  state TEXT PRIMARY KEY,
  challenge TEXT NOT NULL,        -- SHA-256 of the app's secret verifier
  port INTEGER NOT NULL,          -- the app's local callback port
  created INTEGER NOT NULL,
  user_id TEXT,
  code TEXT UNIQUE                -- one-time code handed to the app
);

-- Only a hash of each session token is stored.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created INTEGER NOT NULL,
  last_used INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS backups (
  user_id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  updated INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS extensions (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  version TEXT NOT NULL DEFAULT '1.0.0',
  files TEXT NOT NULL,            -- JSON { path: base64 }
  status TEXT NOT NULL DEFAULT 'pending', -- pending | approved | rejected
  note TEXT,                      -- why it was rejected
  installs INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS extensions_status ON extensions(status);

CREATE TABLE IF NOT EXISTS reports (
  ext_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  created INTEGER NOT NULL,
  PRIMARY KEY (ext_id, user_id)
);

CREATE TABLE IF NOT EXISTS publishes (
  user_id TEXT NOT NULL,
  created INTEGER NOT NULL
);

-- Music video lookups (YouTube), shared by everyone. Misses are cached too, for less time.
CREATE TABLE IF NOT EXISTS video_cache (
  q TEXT PRIMARY KEY,             -- normalized "artist|title"
  video_id TEXT,                  -- NULL when nothing suitable was found
  title TEXT,
  channel TEXT,
  created INTEGER NOT NULL
);

-- Simple per-client rate limits (key = purpose + hashed IP + time window).
CREATE TABLE IF NOT EXISTS rate_limits (
  k TEXT PRIMARY KEY,
  n INTEGER NOT NULL,
  expires INTEGER NOT NULL
);

-- "Wrong lyrics?" reports from the full-screen player. One row per track per reporter.
CREATE TABLE IF NOT EXISTS lyrics_reports (
  url TEXT NOT NULL,              -- the SoundCloud track
  reporter TEXT NOT NULL,         -- hashed IP, only to count each person once
  title TEXT,
  artist TEXT,
  duration INTEGER,
  lrclib_id INTEGER,              -- the lrclib.net entry that was shown, if any
  created INTEGER NOT NULL,
  PRIMARY KEY (url, reporter)
);
