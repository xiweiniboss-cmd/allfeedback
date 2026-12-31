async function rateUsed(env, site, rawIp, day = rlDate()) {
  const ip = ipLimitKey(rawIp);
  if (!ip) return null;
  const db = env && env.PARSE_DB;
  if (db && typeof db.prepare === 'function') {
    try {
      const cur = await withTimeout(db.prepare('SELECT n FROM rate_counter WHERE k = ?').bind(site + ':' + ip + ':' + day).first(), RL_TIMEOUT_MS);
      return Number(cur && cur.n) || 0;
    } catch {}
  }
  return null; // Unknown quota must not look like a fresh allowance.
}

async function handleParseQuota(request, env, site) {
  const ip = request.headers.get('cf-connecting-ip') || '';
  let day = rlDate();
  let used = await rateUsed(env, site, ip, day);
  // A D1 read can straddle Beijing midnight. Do not pair yesterday's count
  // with today's allowance, especially when the holiday ends.
  const current = rlDate();
  if (used !== null && day !== current) {
    day = current;
    used = await rateUsed(env, site, ip, day);
  }
  if (used === null) return json({ ok: false, error: RL_BUSY.msg }, 503);
  const unlimited = christmasUnlimited(day);
  const flags = site === 'kuaishou' ? { limited: !unlimited } : {};
  return json(unlimited
    ? { ok: true, ...flags, unlimited: true, limit: null, used, remaining: null }
    : { ok: true, ...flags, limit: RL_DAILY_LIMIT, used, remaining: Math.max(0, RL_DAILY_LIMIT - used) });
}
