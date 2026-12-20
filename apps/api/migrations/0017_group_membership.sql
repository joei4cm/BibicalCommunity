-- Existing group members retain their history. A new membership has a fresh cutoff.
ALTER TABLE conversations ADD COLUMN group_revision TEXT NOT NULL DEFAULT '0';
ALTER TABLE conversation_members ADD COLUMN muted_until INTEGER;
ALTER TABLE conversation_members ADD COLUMN joined_at INTEGER NOT NULL DEFAULT 0;
