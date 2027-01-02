-- Native background listener. No login token, contact name, message body or SDP.
CREATE TABLE android_direct (
  session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  destination TEXT NOT NULL UNIQUE,
  call_key TEXT,
  messages INTEGER NOT NULL,
  since INTEGER NOT NULL,
  room TEXT,
  deadline INTEGER,
  video INTEGER
);
