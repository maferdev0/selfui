CREATE TABLE proposals (
  id TEXT PRIMARY KEY,
  seq INTEGER NOT NULL UNIQUE,
  round INTEGER NOT NULL,
  title TEXT NOT NULL,
  rationale TEXT NOT NULL,
  axes TEXT NOT NULL,
  manifest TEXT NOT NULL,
  errors TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  used_at INTEGER
);
ALTER TABLE conversation ADD COLUMN proposal_round INTEGER NOT NULL DEFAULT 1;
