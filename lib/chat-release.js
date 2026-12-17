// Transitional Pages release. Fixed additive migration only, no caller input.
// Remove this startup hook once both chat writers have switched.
const ddl = [
  `CREATE TABLE IF NOT EXISTS chat_uploads (
  att_key TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('pending','live','removing','confirm','done')),
  due INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;`,
  `CREATE INDEX IF NOT EXISTS idx_upload_due ON chat_uploads(due) WHERE state IN ('pending','removing','confirm');`,
  `CREATE INDEX IF NOT EXISTS idx_chat_attachment ON chat_messages(att_key) WHERE att_key <> '';`,
  `CREATE TABLE IF NOT EXISTS chat_receipts (
  operation TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  message_id INTEGER NOT NULL UNIQUE,
  fingerprint TEXT NOT NULL
) WITHOUT ROWID;`,
  `CREATE INDEX IF NOT EXISTS idx_receipt_session ON chat_receipts(session_id);`,
  `CREATE VIEW IF NOT EXISTS chat_submit AS
  SELECT NULL AS operation, NULL AS fingerprint, NULL AS session_id, NULL AS site,
    NULL AS sender, NULL AS body, NULL AS preview, NULL AS att_key,
    NULL AS att_type, NULL AS att_name, NULL AS att_size, NULL AS created_at WHERE 0;`,
  `CREATE TRIGGER IF NOT EXISTS chat_submit_insert INSTEAD OF INSERT ON chat_submit
BEGIN
  UPDATE chat_uploads SET state='live',due=0
    WHERE att_key=NEW.att_key AND session_id=NEW.session_id AND state='pending';
  SELECT CASE WHEN NEW.att_key<>'' AND changes()<>1 THEN RAISE(ABORT,'inactive upload') END;

  INSERT INTO chat_messages(session_id,sender,body,att_key,att_type,att_name,att_size,created_at)
    VALUES(NEW.session_id,NEW.sender,NEW.body,NEW.att_key,NEW.att_type,NEW.att_name,NEW.att_size,NEW.created_at);
  SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'missing message') END;
  INSERT INTO chat_receipts(operation,session_id,message_id,fingerprint)
    VALUES(NEW.operation,NEW.session_id,last_insert_rowid(),NEW.fingerprint);
  SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'missing receipt') END;

  UPDATE chat_sessions SET status='open',
    unread_admin=CASE WHEN NEW.sender='user' THEN unread_admin+1 ELSE 0 END,
    unread_user=unread_user+(NEW.sender='admin'),
    last_msg=NEW.preview,last_sender=NEW.sender,last_msg_at=NEW.created_at,updated_at=NEW.created_at
    WHERE id=NEW.session_id AND site=NEW.site;
  SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'missing session') END;
END;`,
  `CREATE TRIGGER IF NOT EXISTS chat_message_guard BEFORE INSERT ON chat_messages
WHEN NOT EXISTS (SELECT 1 FROM chat_sessions WHERE id=NEW.session_id)
  OR EXISTS (SELECT 1 FROM chat_uploads WHERE att_key=NEW.att_key
    AND (state<>'live' OR session_id<>NEW.session_id))
BEGIN
  SELECT RAISE(ABORT,'inactive chat or attachment');
END;`,
  `CREATE TRIGGER IF NOT EXISTS chat_remove_session AFTER DELETE ON chat_sessions
BEGIN
  INSERT INTO chat_uploads(att_key,session_id,state,due)
    SELECT att_key,OLD.id,'removing',0 FROM chat_messages
    WHERE session_id=OLD.id AND att_key<>'' AND instr(att_key,'chat/'||OLD.id||'/')=1
    ON CONFLICT(att_key) DO UPDATE SET state='removing',due=0,attempts=0
    WHERE session_id=OLD.id AND state='live';
  DELETE FROM chat_receipts WHERE session_id=OLD.id;
  DELETE FROM chat_messages WHERE session_id=OLD.id;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM chat_messages WHERE session_id=OLD.id)
    THEN RAISE(ABORT,'incomplete deletion') END;
END;`,
];
const check = `SELECT count(*) AS n FROM sqlite_schema WHERE name IN
  ('chat_uploads','idx_upload_due','idx_chat_attachment','chat_receipts','idx_receipt_session',
   'chat_submit','chat_submit_insert','chat_message_guard','chat_remove_session')`;

async function migrate(db) {
  if ((await db.prepare(check).first()).n === ddl.length) return true;
  await db.batch(ddl.map(sql => db.prepare(sql)));
  return (await db.prepare(check).first()).n === ddl.length;
}

let startup;
export function ready(db) {
  return startup ??= migrate(db).catch(() => false);
}
