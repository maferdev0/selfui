CREATE TABLE submissions (
  id INTEGER PRIMARY KEY,
  form TEXT NOT NULL,
  data TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  read INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX submissions_form_created ON submissions (form, created_at);
