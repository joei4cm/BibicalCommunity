-- The pin references the original encrypted message. No copy of its content is stored.
ALTER TABLE conversations ADD COLUMN board_revision TEXT NOT NULL DEFAULT '0';
ALTER TABLE conversations ADD COLUMN notice_ct TEXT;
ALTER TABLE conversations ADD COLUMN pinned_id TEXT;
CREATE TABLE group_invites (
  conversation_id TEXT PRIMARY KEY NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  token_ct TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE group_requests (
  id TEXT PRIMARY KEY NOT NULL,
  conversation_id TEXT NOT NULL REFERENCES group_invites(conversation_id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  UNIQUE(conversation_id, user_id)
);
CREATE INDEX group_queue ON group_requests(conversation_id, status, created_at);
