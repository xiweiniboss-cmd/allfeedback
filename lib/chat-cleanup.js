// Preserve the cleanup phase (confirm/removing) across failures. Together
// with attempts>=8 it durably records a failed job, including legacy rows.
const phases = "state IN ('pending','removing','confirm')";
const unreferenced = `NOT EXISTS(SELECT 1 FROM chat_messages m
  WHERE m.att_key=chat_uploads.att_key AND m.att_key<>'')`;
const quarantine = Number.MAX_SAFE_INTEGER;
const day = 86400000;

export async function cleanupStatus(db, now = Date.now()) {
  return db.prepare(`SELECT count(*) AS failed,
    count(CASE WHEN due=? OR state='pending' THEN 1 END) AS quarantined,
    count(CASE WHEN due<=? AND state<>'pending' AND ${unreferenced} THEN 1 END) AS retryable,
    min(CASE WHEN due<? AND state<>'pending' AND ${unreferenced} THEN due END) AS earliestRetry
    FROM chat_uploads WHERE ${phases} AND attempts>=8`).bind(quarantine, now, quarantine).first();
}

// Only the R2 owner drains this queue. Admin retries select due failures
// server-side; neither a session nor an object key comes from the caller.
export async function drainUploads(db, bucket, sid = '', now = Date.now(), mode = 'normal') {
  const stats = { files: 0, fileErrors: 0 };
  if (!bucket) return stats;
  const eligible = mode === 'retry' ? "attempts>=8 AND state<>'pending'"
    : mode === 'scheduled' ? "(attempts<8 OR (state<>'pending' AND due<=?))"
    : 'attempts<8';
  // After exhaustion, allow at most one automatic probe per day, even
  // across restarts. Manual retries still respect the last 128 min backoff.
  const cutoff = mode === 'scheduled' ? [now - day] : [];
  const rows = await db.prepare(`SELECT att_key,session_id FROM chat_uploads
    WHERE ${phases} AND due<=? AND ${eligible}
    AND (?='' OR session_id=?) AND ${unreferenced}
    ORDER BY due LIMIT 8`).bind(now, ...cutoff, sid, sid).all();
  for (const { att_key: key, session_id: session } of rows.results) {
    if (!key.startsWith('chat/' + session + '/') || !/^chat\/ch_[a-z0-9_]{6,64}\/[A-Za-z0-9._-]{1,120}$/.test(key) || key.includes('..')) {
      await db.prepare(`UPDATE chat_uploads SET attempts=8,due=?
        WHERE att_key=? AND session_id=? AND due<=? AND ${phases}`)
        .bind(quarantine, key, session, now).run();
      continue;
    }
    // Recheck eligibility and all references while claiming, then persist
    // backoff before touching R2. Do not reset attempts to unlock a retry.
    const job = await db.prepare(`UPDATE chat_uploads SET
      state=CASE WHEN state='pending' THEN 'confirm' ELSE state END,
      attempts=attempts+1,due=?+60000*(1<<min(attempts,7))
      WHERE att_key=? AND session_id=? AND ${phases}
      AND due<=? AND ${eligible} AND ${unreferenced}
      RETURNING attempts,state`).bind(now, key, session, now, ...cutoff).first();
    if (!job) continue;
    try {
      await bucket.delete(key);
      stats.files++;
      // A timed-out PUT may finish late. Recheck abandoned uploads once.
      const confirm = job.state === 'confirm';
      await db.prepare(`UPDATE chat_uploads SET state=?,due=?,attempts=0
        WHERE att_key=? AND state=? AND attempts=?`)
        .bind(confirm ? 'removing' : 'done', confirm ? now + day : 0, key, job.state, job.attempts).run();
    } catch { stats.fileErrors++; }
  }
  return stats;
}
