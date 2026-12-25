const DASHBOARD_SITES = Object.freeze({
  tiktok: 'TikTok站', xhs: '小红书站', douyin: '抖音站',
  youtube: 'YouTube站', bilibili: 'B站', kuaishou: '快手站',
});
async function aggregateValues(env, prefix) {
  const out = new Map();
  try {
    const { results } = await budgetDeadline(env.PARSE_DB.prepare(
      'SELECT k,n FROM rate_counter WHERE k>=? AND k<?'
    ).bind(STATS_KEY + prefix, STATS_KEY + prefix + '~').all());
    for (const { k, n } of results) out.set(k.slice(STATS_KEY.length), statNumber(n));
  } catch { /* KV also covers legacy deployments without the aggregate keys. */ }
  return out;
}
async function siteTotal(env, key) {
  const [totals, legacy] = await Promise.all([aggregateValues(env, key), statKv(env.FEEDBACK_KV, key)]);
  return Math.max(totals.get(key) || 0, statNumber(legacy));
}
async function handleStatsAll(request, env) {
  if (!(await isAdmin(request, env))) return json({ ok: false, error: '无权访问' }, 403);
  const ids = Object.keys(DASHBOARD_SITES);
  const [totals, legacy] = await Promise.all([
    aggregateValues(env, 'stats_parse_'),
    Promise.all(ids.map(site => statKv(env.FEEDBACK_KV, 'stats_parse_' + site))),
  ]);
  const sites = ids.map((site, i) => ({
    name: DASHBOARD_SITES[site],
    count: Math.max(totals.get('stats_parse_' + site) || 0, statNumber(legacy[i])),
  }));
  return json({ ok: true, sites });
}

async function handleParseHistory(request, env) {
  if (!(await isAdmin(request, env))) return json({ ok: false, error: '无权访问' }, 403);
  const histories = await Promise.all(Object.entries(DASHBOARD_SITES).map(async ([site, name]) => {
    try {
      const raw = await statKv(env.FEEDBACK_KV, 'parsehist_' + site);
      const history = JSON.parse(raw || '[]');
      if (Array.isArray(history)) return history.slice(0, 20).map(item => ({ ...item, site: name }));
    } catch { /* A malformed history must not suppress other sites. */ }
    return [];
  }));
  const all = histories.flat().sort((a, b) => statNumber(b.t) - statNumber(a.t));
  return json({ ok: true, items: all.slice(0, 50) });
}

async function legacyGeography(kv) {
  const out = new Map();
  if (!kv) return out;
  let cursor;
  do {
    const page = await kv.list({ prefix: 'geoparse_', cursor });
    const keys = page.keys.map(key => key.name).filter(key => /^geoparse_[a-z]+_[A-Z]{2}$/.test(key));
    // Workers KV accepts up to 100 text keys in one read. Keep a bounded
    // parallel fallback for older bindings without multi-key reads.
    for (let i = 0; i < keys.length; i += 100) {
      const group = keys.slice(i, i + 100);
      let values;
      try { values = await kv.get(group); } catch {}
      if (values instanceof Map) {
        for (const [key, value] of values) out.set(key, statNumber(value));
      } else {
        for (let j = 0; j < group.length; j += 20) {
          await Promise.all(group.slice(j, j + 20).map(async key => {
            out.set(key, statNumber(await statKv(kv, key)));
          }));
        }
      }
    }
    if (page.list_complete || !page.cursor || page.cursor === cursor) break;
    cursor = page.cursor;
  } while (cursor);
  return out;
}

async function handleGeoStats(request, env) {
  if (!(await isAdmin(request, env))) return json({ ok: false, error: '无权访问' }, 403);
  const byCountry = {};
  const bySite = Object.fromEntries(Object.keys(DASHBOARD_SITES).map(site => [site, {}]));
  const [totals, legacy] = await Promise.all([
    aggregateValues(env, 'geoparse_'),
    legacyGeography(env.FEEDBACK_KV).catch(() => new Map()),
  ]);
  for (const [key, value] of legacy) totals.set(key, Math.max(totals.get(key) || 0, value));
  for (const [key, n] of totals) {
    const match = /^geoparse_([a-z]+)_([A-Z]{2})$/.exec(key);
    if (!match || !Object.hasOwn(bySite, match[1]) || !n) continue;
    const [, site, cc] = match;
    byCountry[cc] = (byCountry[cc] || 0) + n;
    bySite[site][cc] = n;
  }
  return json({ ok: true, byCountry, bySite });
}
