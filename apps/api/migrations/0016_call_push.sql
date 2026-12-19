-- One opt-in destination per session. A token cannot be shared across accounts.
CREATE TABLE IF NOT EXISTS call_push (
  session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  destination TEXT NOT NULL UNIQUE,
  payload TEXT NOT NULL
);
