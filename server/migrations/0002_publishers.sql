-- Verified publishers and extension network permissions (nymori 0.5.0).
-- Run once on an existing database: npm run db:migrate
ALTER TABLE users ADD COLUMN verified INTEGER NOT NULL DEFAULT 0;
ALTER TABLE extensions ADD COLUMN network TEXT NOT NULL DEFAULT '[]';
