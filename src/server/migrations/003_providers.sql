CREATE TABLE provider_keys (
  id TEXT PRIMARY KEY,
  ciphertext TEXT NOT NULL,
  last4 TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
