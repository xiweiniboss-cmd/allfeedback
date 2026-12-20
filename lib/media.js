// All client reports are advisory. No user-supplied site, cost or billing fields.
const origins = new Map([
  ['alljiexi.pages.dev','alljiexi'], ['mifan.loc.cc','alljiexi'],
  ['douyinqushuiyin.pages.dev','douyin'], ['kuaishoujiexi.pages.dev','kuaishou'],
  ['xiaohongshuqushuiyin.pages.dev','xiaohongshu'], ['youtubejiexisite.pages.dev','youtube'],
  ['tiktokshipingjiexi.pages.dev','tiktok'], ['bilibilishipinjiexi.pages.dev','bilibili'],
  ['insjiexi.xiweiniboss.workers.dev','ins'], ['weibojiexiceshi.xiweiniboss.workers.dev','weibo'],
  ['bilibilitest.xiweiniboss.workers.dev','bilibilitest'], ['doubaojiexi.pages.dev','doubao'],
  ['xxiazaibykele.pages.dev','x'], ['bizhanjiexi.pages.dev','bizhanjiexi'],
  ['douyinjiexibykele.pages.dev','douyinjiexibykele'],
].map(([host,site]) => ['https://' + host,site]));
const windows = new Map();
let minute = -1;
function withinLimit(request, site, now) {
  // Best effort per-isolate write cap. Only held for the current minute.
  const slot = Math.floor(now/60000);
  if (minute !== slot) { minute = slot; windows.clear(); }
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const key = site + '/' + ip;
  if ((windows.get(site) || 0) >= 300 || (windows.get(key) || 0) >= 40) return false;
  for (const k of [key,site]) windows.set(k, (windows.get(k) || 0) + 1);
  return true;
}
export async function recordMedia(request, db) {
  const origin = request.headers.get('Origin');
  const site = origins.get(origin);
  const headers = { 'Cache-Control':'no-store', Vary:'Origin' };
  const reply = status => new Response(null,{status,headers});
  if (request.method !== 'POST') return reply(405);
  if (!site) return reply(403);
  headers['Access-Control-Allow-Origin'] = origin;
  if (!/^text\/plain(?:;|$)/i.test(request.headers.get('content-type') || '')) return reply(415);
  if (Number(request.headers.get('content-length')) > 32 || !request.body) return reply(400);
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let raw = '', bytes = 0;
  for (;;) {
    const {done,value} = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > 32) { await reader.cancel(); return reply(400); }
    raw += decoder.decode(value,{stream:true});
  }
  const match = /^(ready|failed|cancel|native|retry|reuse|joined|share|save),([0-9]{1,7})$/.exec(raw + decoder.decode());
  if (!match || +match[2] > 3600000) return reply(400);
  const now = Date.now();
  if (!withinLimit(request,site,now)) return reply(429);
  if (!db) return reply(503);
  await db.prepare('INSERT INTO media_quality(day,site,kind,n,ms) VALUES(?,?,?,1,?) ' +
    'ON CONFLICT(day,site,kind) DO UPDATE SET n=n+1,ms=ms+excluded.ms')
    .bind(Math.floor((now+28800000)/86400000),site,match[1],+match[2]).run();
  return reply(204);
}

export async function mediaSummary(url, db) {
  const days = Number(url.searchParams.get('days') || 7);
  if (![1,7,30].includes(days)) return null;
  const today = Math.floor((Date.now()+28800000)/86400000);
  const {results} = await db.prepare('SELECT site,kind,sum(n) AS n,sum(ms) AS ms FROM media_quality ' +
    'WHERE day BETWEEN ? AND ? GROUP BY site,kind ORDER BY site,kind').bind(today-days+1,today).all();
  return {ok:true, days, rows:results};
}
