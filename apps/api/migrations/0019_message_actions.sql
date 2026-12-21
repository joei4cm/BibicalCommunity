ALTER TABLE conversations ADD COLUMN message_revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE messages ADD COLUMN change_seq INTEGER NOT NULL DEFAULT 0;
ALTER TABLE messages ADD COLUMN edited_at INTEGER;
ALTER TABLE messages ADD COLUMN recalled_at INTEGER;
CREATE INDEX message_changes ON messages(conversation_id, change_seq);
CREATE TABLE message_reactions (
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji TEXT NOT NULL,
  PRIMARY KEY(message_id,user_id)
);

-- Keep the original ordering cursor stable. A second cursor delivers updates
-- for older messages, including repeated changes within the same millisecond.
CREATE TRIGGER message_changed AFTER UPDATE OF edited_at, recalled_at ON messages
BEGIN
  UPDATE conversations SET message_revision=message_revision+1,
    board_revision=CASE WHEN pinned_id=NEW.id AND NEW.recalled_at IS NOT NULL THEN hex(randomblob(16)) ELSE board_revision END,
    pinned_id=CASE WHEN pinned_id=NEW.id AND NEW.recalled_at IS NOT NULL THEN NULL ELSE pinned_id END
  WHERE id=NEW.conversation_id;
  UPDATE messages SET change_seq=(SELECT message_revision FROM conversations WHERE id=NEW.conversation_id) WHERE id=NEW.id;
END;
CREATE TRIGGER channel_arrival AFTER INSERT ON conversation_members
BEGIN
  UPDATE conversations SET group_revision=hex(randomblob(16)) WHERE id=NEW.conversation_id AND kind='channel';
END;
CREATE TRIGGER channel_departure AFTER DELETE ON conversation_members
BEGIN
  UPDATE conversations SET group_revision=hex(randomblob(16)) WHERE id=OLD.conversation_id AND kind='channel';
END;
CREATE TRIGGER channel_rights AFTER UPDATE OF role ON conversation_members
BEGIN
  UPDATE conversations SET group_revision=hex(randomblob(16)) WHERE id=NEW.conversation_id AND kind='channel';
END;

-- Expiry and remote wipe also remove reaction metadata.
CREATE TRIGGER message_reaction_cleanup AFTER UPDATE OF tombstoned ON messages
WHEN NEW.tombstoned=1 AND OLD.tombstoned=0
BEGIN
  DELETE FROM message_reactions WHERE message_id=NEW.id;
END;
