-- nymori server database (Cloudflare D1 / SQLite).
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,            -- Discord user id
  username TEXT NOT NULL,
  display_name TEXT,
  avatar TEXT,                    -- Discord avatar hash
  created INTEGER NOT NULL,
  banned INTEGER NOT NULL DEFAULT 0,
  verified INTEGER NOT NULL DEFAULT 0  -- a publisher the nymori team has checked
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
  updated INTEGER NOT NULL,
  network TEXT NOT NULL DEFAULT '[]'  -- JSON list of hostnames it may fetch from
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

-- Profiles: what people show on their nymori profile. One row per user, made on first save.
CREATE TABLE IF NOT EXISTS profiles (
  user_id TEXT PRIMARY KEY,
  bio TEXT NOT NULL DEFAULT '',
  banner TEXT NOT NULL DEFAULT 'aurora', -- a preset name, 'art' (banner_art) or 'image' (banners)
  banner_art TEXT,                -- SoundCloud artwork URL (i*.sndcdn.com) when banner = 'art'
  accent TEXT NOT NULL DEFAULT '',  -- #rrggbb, '' = theme's
  private INTEGER NOT NULL DEFAULT 0,        -- 1: only friends see the profile
  share_activity INTEGER NOT NULL DEFAULT 1, -- 1: friends see what you're playing
  show_stats INTEGER NOT NULL DEFAULT 1,     -- 1: monthly stats on the profile
  updated INTEGER NOT NULL
);

-- Favorite songs on a profile, in order (pos).
CREATE TABLE IF NOT EXISTS favorites (
  user_id TEXT NOT NULL,
  pos INTEGER NOT NULL,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  artist TEXT NOT NULL DEFAULT '',
  artwork TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (user_id, url)
);

-- Friends. A request is a row with accepted = 0 (from -> to); accepting sets accepted = 1.
-- Each friendship is one row, whoever asked first.
CREATE TABLE IF NOT EXISTS friends (
  from_id TEXT NOT NULL,
  to_id TEXT NOT NULL,
  accepted INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL,
  PRIMARY KEY (from_id, to_id)
);
CREATE INDEX IF NOT EXISTS friends_to ON friends(to_id);

-- What each person is playing right now (only sent while they share it). Old rows mean offline.
CREATE TABLE IF NOT EXISTS presence (
  user_id TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  artist TEXT NOT NULL DEFAULT '',
  artwork TEXT NOT NULL DEFAULT '',
  playing INTEGER NOT NULL DEFAULT 1,
  updated INTEGER NOT NULL
);

-- Monthly listening stats: plays per track per month ('2026-12').
CREATE TABLE IF NOT EXISTS plays (
  user_id TEXT NOT NULL,
  month TEXT NOT NULL,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  artist TEXT NOT NULL DEFAULT '',
  artwork TEXT NOT NULL DEFAULT '',
  duration INTEGER NOT NULL DEFAULT 0,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, month, url)
);

-- "Report profile" (bio or name breaking the rules). One per reporter.
CREATE TABLE IF NOT EXISTS profile_reports (
  user_id TEXT NOT NULL,
  reporter TEXT NOT NULL,
  reason TEXT NOT NULL,
  created INTEGER NOT NULL,
  PRIMARY KEY (user_id, reporter)
);

-- Linked SoundCloud accounts: proven by a code put in the SoundCloud bio (see scLinkCheck).
CREATE TABLE IF NOT EXISTS sc_links (
  user_id TEXT PRIMARY KEY,       -- nymori user
  sc_id TEXT,                     -- SoundCloud account id, once proven
  permalink TEXT NOT NULL,        -- soundcloud.com/<permalink>
  code TEXT,                      -- the code to put in the bio while linking
  shown INTEGER NOT NULL DEFAULT 1,     -- 1: show "nymori profile" on their SoundCloud page
  verified INTEGER NOT NULL DEFAULT 0,
  updated INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS sc_links_sc_id ON sc_links(sc_id);

-- Uploaded banner pictures.
CREATE TABLE IF NOT EXISTS banners (
  user_id TEXT PRIMARY KEY,
  type TEXT NOT NULL,      -- image/jpeg, image/png or image/webp
  data BLOB NOT NULL,      -- at most 600 KB
  updated INTEGER NOT NULL -- also the picture's version in its address
);
