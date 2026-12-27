-- D1 数据库 parse_log（id 70f93ce3-4631-4987-ab6b-54188a73a134），绑定名 PARSE_DB
-- 新建库时整份执行；线上库的变更见 shared/migrations/（只做加法 / 索引调整，不丢数据）。
-- 解析失败（ok=0）和解析记录都在这一张表里：失败记录只填 ts/site/url/ok/status/reason，解析记录会再填 IP、归属地、设备。
CREATE TABLE IF NOT EXISTS parse_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,            -- 毫秒时间戳
  site TEXT NOT NULL,             -- douyin / xiaohongshu / bilibili / youtube / tiktok / kuaishou / weibo
  url TEXT NOT NULL DEFAULT '',   -- 去掉令牌类参数后的链接
  ok INTEGER NOT NULL DEFAULT 0,  -- 1 成功 0 失败
  status INTEGER NOT NULL DEFAULT 0,
  reason TEXT NOT NULL DEFAULT '', -- 失败原因（里面的链接也去掉了令牌）
  ip TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT '',
  region TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  device_id TEXT NOT NULL DEFAULT '',
  ua TEXT NOT NULL DEFAULT '',
  fp TEXT NOT NULL DEFAULT '',    -- 设备指纹（32 位十六进制）
  cover TEXT DEFAULT '',          -- 预览封面（只存 https 链接，≤500 字；2026-11-19 加）
  title TEXT DEFAULT '',          -- 预览标题（≤120 字）
  media TEXT DEFAULT ''           -- 类型：video / image / images / mix / audio / live
);
-- 索引只留查询真正用得上的（D1 每多一个索引，每插一行、删一行都多算一次写入）：
--   ts：按日期筛、失败统计、30 天清理；site / ip：后台按站点、IP 筛（索引自带 rowid，按 id 倒序翻页不用再排序）。
--   设备、指纹筛选量小，按 id 倒序扫描即可，不单独建索引。
CREATE INDEX IF NOT EXISTS idx_pl_ts ON parse_log(ts);
CREATE INDEX IF NOT EXISTS idx_pl_site1 ON parse_log(site);
CREATE INDEX IF NOT EXISTS idx_pl_ip1 ON parse_log(ip);
CREATE TABLE IF NOT EXISTS blocklist (
  type TEXT NOT NULL CHECK (type IN ('ip','device','fp')),
  value TEXT NOT NULL,            -- IPv4 原样；IPv6 存 /64 形式（xxxx:xxxx:xxxx:xxxx::/64）；设备存 UUID；指纹存 32 位十六进制
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (type, value)
);
-- 微博站的频控计数（以前写在共用 KV 里）：k = 'wb:<IP 或 IPv6 /64>:<北京日期>'，n 当天次数，last 上次解析时间，exp 过期时间
CREATE TABLE IF NOT EXISTS rate_counter (
  k TEXT PRIMARY KEY,
  n INTEGER NOT NULL DEFAULT 0,
  last INTEGER NOT NULL DEFAULT 0,
  exp INTEGER NOT NULL
) WITHOUT ROWID;

-- 在线对话会话表 / 消息表 / 管理员在线心跳（2026-12-06 新增）
CREATE TABLE IF NOT EXISTS chat_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL,
  site TEXT NOT NULL,
  page TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT '',
  region TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  device_id TEXT NOT NULL DEFAULT '',
  ua TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  unread_admin INTEGER NOT NULL DEFAULT 0,
  unread_user INTEGER NOT NULL DEFAULT 0,
  last_msg TEXT NOT NULL DEFAULT '',
  last_sender TEXT NOT NULL DEFAULT '',
  last_msg_at INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_cs_updated ON chat_sessions(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_cs_site_upd ON chat_sessions(site, updated_at DESC);

CREATE TABLE IF NOT EXISTS chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  sender TEXT NOT NULL CHECK (sender IN ('user', 'admin')),
  body TEXT NOT NULL DEFAULT '',
  att_key TEXT NOT NULL DEFAULT '',
  att_type TEXT NOT NULL DEFAULT '',
  att_name TEXT NOT NULL DEFAULT '',
  att_size INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cm_sess_id ON chat_messages(session_id, id);

CREATE TABLE IF NOT EXISTS chat_presence (
  k TEXT PRIMARY KEY,
  last_seen INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;
-- Apply after live-chat. No rewrite of legacy messages or sessions.
CREATE TABLE IF NOT EXISTS chat_uploads (
  att_key TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('pending','live','removing','confirm','done')),
  due INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_upload_due ON chat_uploads(due) WHERE state IN ('pending','removing','confirm');
CREATE INDEX IF NOT EXISTS idx_chat_attachment ON chat_messages(att_key) WHERE att_key <> '';

CREATE TABLE IF NOT EXISTS chat_receipts (
  operation TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  message_id INTEGER NOT NULL UNIQUE,
  fingerprint TEXT NOT NULL
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_receipt_session ON chat_receipts(session_id);

-- One D1 statement. RAISE(ABORT) also rolls back an ignored/zero-row write.
CREATE VIEW IF NOT EXISTS chat_submit AS
  SELECT NULL AS operation, NULL AS fingerprint, NULL AS session_id, NULL AS site,
    NULL AS sender, NULL AS body, NULL AS preview, NULL AS att_key,
    NULL AS att_type, NULL AS att_name, NULL AS att_size, NULL AS created_at WHERE 0;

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

-- Protect legacy insert paths too. Once claimed, a key cannot become live again.
CREATE TRIGGER IF NOT EXISTS chat_message_guard BEFORE INSERT ON chat_messages
WHEN NOT EXISTS (SELECT 1 FROM chat_sessions WHERE id=NEW.session_id)
  OR EXISTS (SELECT 1 FROM chat_uploads WHERE att_key=NEW.att_key
    AND (state<>'live' OR session_id<>NEW.session_id))
BEGIN
  SELECT RAISE(ABORT,'inactive chat or attachment');
END;

CREATE TRIGGER IF NOT EXISTS chat_remove_session AFTER DELETE ON chat_sessions
BEGIN
  -- Leave in-flight PUTs on their original grace period.
  INSERT INTO chat_uploads(att_key,session_id,state,due)
    SELECT att_key,OLD.id,'removing',0 FROM chat_messages
    WHERE session_id=OLD.id AND att_key<>'' AND instr(att_key,'chat/'||OLD.id||'/')=1
    ON CONFLICT(att_key) DO UPDATE SET state='removing',due=0,attempts=0
    WHERE session_id=OLD.id AND state='live';
  DELETE FROM chat_receipts WHERE session_id=OLD.id;
  DELETE FROM chat_messages WHERE session_id=OLD.id;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM chat_messages WHERE session_id=OLD.id)
    THEN RAISE(ABORT,'incomplete deletion') END;
END;

-- Beijing calendar days. Counters contain no request identifiers or URLs.
CREATE TABLE IF NOT EXISTS media_quality (
  day INTEGER NOT NULL, site TEXT NOT NULL, kind TEXT NOT NULL,
  n INTEGER NOT NULL, ms INTEGER NOT NULL, PRIMARY KEY (day,site,kind)
) WITHOUT ROWID;
-- Short-lived keyed digests and upstream backoff deadlines, in milliseconds.
CREATE TABLE IF NOT EXISTS media_guard (
  k TEXT PRIMARY KEY, exp INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_media_guard_exp ON media_guard(exp);
-- Five-minute server and browser totals. No request or user identifiers.
CREATE TABLE IF NOT EXISTS media_window(
 slot INTEGER NOT NULL, site TEXT NOT NULL, route TEXT NOT NULL,
 n INTEGER NOT NULL, ok INTEGER NOT NULL, ms INTEGER NOT NULL, slow INTEGER NOT NULL,
 priced INTEGER NOT NULL, micros INTEGER NOT NULL,
 PRIMARY KEY(slot,site,route)
) WITHOUT ROWID;
-- Confirmed daily RedFox totals, entered only via authenticated same-origin requests.
CREATE TABLE IF NOT EXISTS media_invoice(
 day INTEGER NOT NULL,site TEXT NOT NULL, micros INTEGER NOT NULL CHECK(micros>=0),
 edited INTEGER NOT NULL, PRIMARY KEY(day,site)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS media_alert(
 slot INTEGER NOT NULL, site TEXT NOT NULL, route TEXT NOT NULL,
 reason TEXT NOT NULL, n INTEGER NOT NULL, affected INTEGER NOT NULL,
 PRIMARY KEY(slot,site,route,reason)
) WITHOUT ROWID;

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
