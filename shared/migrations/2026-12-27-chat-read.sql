-- Apply both statements together. No message or session data is rewritten.
DROP TRIGGER IF EXISTS chat_submit_insert;
CREATE TRIGGER IF NOT EXISTS chat_submit_insert INSTEAD OF INSERT ON chat_submit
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
    unread_admin=CASE WHEN NEW.sender='user' THEN unread_admin+1 ELSE unread_admin END,
    unread_user=unread_user+(NEW.sender='admin'),
    last_msg=NEW.preview,last_sender=NEW.sender,last_msg_at=NEW.created_at,updated_at=NEW.created_at
    WHERE id=NEW.session_id AND site=NEW.site;
  SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'missing session') END;
END;
