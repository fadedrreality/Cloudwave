-- Uploaded banner pictures (nymori 0.7.0).
-- Run once on an existing database: npm run db:migrate
CREATE TABLE IF NOT EXISTS banners (
  user_id TEXT PRIMARY KEY,
  type TEXT NOT NULL,      -- image/jpeg, image/png or image/webp
  data BLOB NOT NULL,      -- at most 600 KB
  updated INTEGER NOT NULL -- also the picture's version in its address
);
