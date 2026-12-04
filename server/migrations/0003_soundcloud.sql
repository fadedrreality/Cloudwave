-- Linked SoundCloud accounts (nymori 0.6.0).
-- Run once on an existing database: npm run db:migrate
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
