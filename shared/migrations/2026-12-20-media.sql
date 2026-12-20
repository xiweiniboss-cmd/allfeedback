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
