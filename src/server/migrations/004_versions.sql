CREATE TABLE version_nodes (
  id TEXT PRIMARY KEY,
  seq INTEGER NOT NULL UNIQUE,
  parent_id TEXT,
  manifest TEXT NOT NULL,
  summary TEXT NOT NULL,
  message_id TEXT,
  created_at INTEGER NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  errors TEXT NOT NULL DEFAULT '[]',
  parent_pruned INTEGER NOT NULL DEFAULT 0,
  fork_depth INTEGER NOT NULL DEFAULT 0,
  redo_child_id TEXT
);
CREATE INDEX version_nodes_parent ON version_nodes (parent_id);
CREATE TABLE version_pointers (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  draft_id TEXT,
  published_id TEXT
);
INSERT INTO version_pointers (id, draft_id, published_id) VALUES (1, NULL, NULL);
