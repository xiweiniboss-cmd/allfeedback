function ipLimitKey(ip) { return networkKey(String(ip || '').trim()); }
// ================= 原子频控（D1 rate_counter，和微博站共用同一张表） =================
// 每 IP（IPv6 按 /64）每个北京时间自然日最多成功解析 30 次。
// 调用上游前原子记录 60 秒冷却，拿到结果后再原子增加成功次数。
// D1 出错 / 超过 2 秒：直接拒绝（503「服务繁忙，请稍后再试」），不再退回 KV。
// 缺少 PARSE_DB 同样拒绝；本地测试需提供 D1，预览不再回退 KV。
const RL_COOLDOWN_SECS = 60;
const RL_DAILY_LIMIT = 30;
// Use the Beijing admission day even if settlement crosses midnight.
// SQLite comparisons require a finite bound. Keep counters and cooldowns intact.
function christmasUnlimited(day) {
  return day >= '2026-12-25' && day <= '2027-01-01';
}
function parseLimit(day) {
  return christmasUnlimited(day) ? Number.MAX_SAFE_INTEGER : RL_DAILY_LIMIT;
}

const RL_TIMEOUT_MS = 2000;
function rlDate(now = Date.now()) {
  return new Date(now + 8 * 3600 * 1000).toISOString().slice(0, 10);
}
function rlWithTimeout(p, ms) {
  let t;
  return Promise.race([p, new Promise((_, rej) => { t = setTimeout(() => rej(new Error('timeout')), ms); })]).finally(() => clearTimeout(t));
}
const RL_BUSY = { ok: false, status: 503, msg: '服务繁忙，请稍后再试' };
function rlDeny(now, last, used, limit = RL_DAILY_LIMIT, cooldownSecs = RL_COOLDOWN_SECS) {
  const reset = Math.ceil((86400000 - ((now + 8 * 3600000) % 86400000)) / 1000);
  const wait = Math.max(0, Math.ceil((last + cooldownSecs * 1000 - now) / 1000));
  if (used >= limit) return { ok: false, status: 429, retryAfter: Math.max(reset, wait), msg: '今日解析次数已用完（' + limit + ' 次），明天再来吧' };
  if (cooldownSecs > 0 && wait > 0) {
    return { ok: false, status: 429, retryAfter: wait, msg: '解析太频繁，请 ' + wait + ' 秒后再试' };
  }
  return null;
}
async function rateTake(env, site, rawIp, renew = false) {
  const ip = ipLimitKey(rawIp);
  if (!ip) return RL_BUSY;
  const now = Date.now();
  const limit = parseLimit(rlDate(now));
  const prefix = site + ':' + ip + ':';
  const k = prefix + rlDate(now);
  // A verified one-time ticket spends neither a new slot nor the user's cooldown.
  if (renew && env?.PARSE_DB?.prepare) return { ok: true, key: k, admittedAt: now };
  const cutoff = now - RL_COOLDOWN_SECS * 1000;
  const lowerKey = prefix + rlDate(cutoff);
  const upperKey = prefix + '~'; // 日期后缀为 ISO 格式，此主键范围只查同一网络。
  const db = env && env.PARSE_DB;
  if (db && typeof db.prepare === 'function') {
    try {
      const got = await rlWithTimeout(db.prepare(
        'INSERT INTO rate_counter (k, n, last, exp) SELECT ?, 0, ?, ? WHERE NOT EXISTS ' +
        '(SELECT 1 FROM rate_counter WHERE k >= ? AND k < ? AND last > ?) ' +
        'ON CONFLICT(k) DO UPDATE SET last = excluded.last WHERE rate_counter.n < ? RETURNING n'
      ).bind(k, now, now + 2 * 86400000, lowerKey, upperKey, cutoff, limit).first(), RL_TIMEOUT_MS);
      if (got) return { ok: true, key: k, admittedAt: now };
      const cur = await rlWithTimeout(db.prepare(
        'SELECT (SELECT n FROM rate_counter WHERE k = ?) AS n, MAX(last) AS last FROM rate_counter WHERE k >= ? AND k < ?'
      ).bind(k, lowerKey, upperKey).first(), RL_TIMEOUT_MS);
      return rlDeny(now, Number(cur && cur.last) || 0, Number(cur && cur.n) || 0, limit) || { ok: false, status: 429, retryAfter: 1, msg: '解析太频繁，请稍后再试' };
    } catch (e) { return RL_BUSY; } // D1 挂了 / 超时：拒绝，不退回 KV
  }
  return RL_BUSY; // Missing D1 is a configuration failure, including public previews.
}
async function rateConfirm(env, { key, admittedAt }) {
  try {
    const row = await rlWithTimeout(env.PARSE_DB.prepare(
      'UPDATE rate_counter SET n = n + 1 WHERE k = ? AND n < ? RETURNING n'
    ).bind(key, parseLimit(rlDate(admittedAt))).first(), RL_TIMEOUT_MS);
    if (row) return { ok: true };
    const now = Date.now();
    const limit = parseLimit(rlDate(admittedAt));
    const denied = rlDeny(now, 0, limit, limit);
    if (rlDate(now) !== rlDate(admittedAt)) denied.retryAfter = 1;
    return denied;
  } catch { return RL_BUSY; }
}

async function rateUsed(env, site, rawIp) {
  const ip = ipLimitKey(rawIp);
  if (!ip) return null;
  const db = env && env.PARSE_DB;
  if (db && typeof db.prepare === 'function') {
    try {
      const cur = await rlWithTimeout(db.prepare('SELECT n FROM rate_counter WHERE k = ?').bind(site + ':' + ip + ':' + rlDate()).first(), RL_TIMEOUT_MS);
      return Number(cur && cur.n) || 0;
    } catch {}
  }
  return null; // Unknown quota must not look like a fresh allowance.
}

function parseRateError(rate) {
  const response = json({ ok: false, error: rate.msg }, rate.status);
  if (rate.retryAfter) response.headers.set('Retry-After', String(rate.retryAfter));
  return response;
}
