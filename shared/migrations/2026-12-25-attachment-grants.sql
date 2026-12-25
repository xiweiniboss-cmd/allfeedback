-- One-use grants for alljiexi's relay. Deploy the receiver before this migration.
CREATE TABLE IF NOT EXISTS chat_attachment_grants (
  k TEXT PRIMARY KEY,
  issued INTEGER NOT NULL,
  exp INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_chat_grant_exp ON chat_attachment_grants(exp);
CREATE TRIGGER IF NOT EXISTS purge_chat_grants AFTER INSERT ON chat_attachment_grants
BEGIN
  DELETE FROM chat_attachment_grants WHERE exp <= NEW.issued;
END;
