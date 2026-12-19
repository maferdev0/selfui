CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  seq INTEGER NOT NULL UNIQUE,
  role TEXT NOT NULL,
  parts TEXT NOT NULL,
  status TEXT NOT NULL,
  node_id TEXT,
  model TEXT,
  created_at INTEGER NOT NULL,
  superseded INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE conversation (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  stage TEXT NOT NULL,
  brief TEXT,
  brief_confirmed INTEGER NOT NULL DEFAULT 0,
  style_guide TEXT,
  summary TEXT,
  summary_upto_seq INTEGER NOT NULL DEFAULT 0,
  running_message_id TEXT,
  last_draft_id TEXT
);
INSERT INTO conversation (id, stage) VALUES (1, 'brief');
