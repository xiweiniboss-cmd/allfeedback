// Only the R2 owner drains this queue. Never widen the relay grant to
// authorize a request after session deletion.
export async function drainUploads(db, bucket, sid = '', now = Date.now()) {
  const stats = { files: 0, fileErrors: 0 };
  if (!bucket) return stats;
  const rows = await db.prepare(`SELECT att_key,session_id FROM chat_uploads
    WHERE state IN ('pending','removing','confirm') AND due<=? AND attempts<8
    AND (?='' OR session_id=?)
    AND NOT EXISTS(SELECT 1 FROM chat_messages m WHERE m.att_key=chat_uploads.att_key AND m.att_key<>'')
    ORDER BY due LIMIT 8`).bind(now, sid, sid).all();
  for (const { att_key: key, session_id: session } of rows.results) {
    if (!key.startsWith('chat/' + session + '/') || !/^chat\/ch_[a-z0-9_]{6,64}\/[A-Za-z0-9._-]{1,120}$/.test(key) || key.includes('..')) {
      // Quarantine malformed legacy keys without starving later jobs.
      await db.prepare("UPDATE chat_uploads SET attempts=8 WHERE att_key=? AND due<=? AND state<>'live'")
        .bind(key, now).run();
      continue;
    }
    // Claim and fence late submissions before the external side effect.
    // Persist the retry time even if the worker exits during delete.
    const job = await db.prepare(`UPDATE chat_uploads SET
      state=CASE WHEN state='pending' THEN 'confirm' ELSE state END,
      attempts=attempts+1,due=?+60000*(1<<attempts)
      WHERE att_key=? AND session_id=? AND state IN ('pending','removing','confirm')
      AND due<=? AND attempts<8
      AND NOT EXISTS(SELECT 1 FROM chat_messages WHERE att_key=? AND att_key<>'')
      RETURNING attempts,state`).bind(now, key, session, now, key).first();
    if (!job) continue;
    try {
      await bucket.delete(key);
      stats.files++;
      // A timed-out PUT may finish late. Recheck abandoned uploads once.
      const confirm = job.state === 'confirm';
      await db.prepare(`UPDATE chat_uploads SET state=?,due=?,attempts=0
        WHERE att_key=? AND state=? AND attempts=?`)
        .bind(confirm ? 'removing' : 'done', confirm ? now + 86400000 : 0, key, job.state, job.attempts).run();
    } catch { stats.fileErrors++; }
  }
  return stats;
}
