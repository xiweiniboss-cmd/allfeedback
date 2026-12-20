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
  const match = /^(ready|failed|cancel|native|retry|reuse|joined|share|save|renewed|disk_done|task_ready|task_failed|task_cancel),([0-9]{1,7})$/.exec(raw + decoder.decode());
  if (!match || +match[2] > 3600000) return reply(400);
  const now = Date.now();
  if (!withinLimit(request,site,now)) return reply(429);
  if (!db) return reply(503);
  await db.prepare('INSERT INTO media_quality(day,site,kind,n,ms) VALUES(?,?,?,1,?) ' +
    'ON CONFLICT(day,site,kind) DO UPDATE SET n=n+1,ms=ms+excluded.ms')
    .bind(Math.floor((now+28800000)/86400000),site,match[1],+match[2]).run();
  if (match[1] === 'task_ready' || match[1] === 'task_failed') {
    await db.prepare("INSERT INTO media_window VALUES(?,?,'task',1,?,?,0,0,0) ON CONFLICT(slot,site,route) "+
      'DO UPDATE SET n=n+1,ok=ok+excluded.ok,ms=ms+excluded.ms')
      .bind(Math.floor(now/300000),site,+(match[1]==='task_ready'),+match[2]).run();
  }
  return reply(204);
}

export async function mediaSummary(url, db) {
  const days = Number(url.searchParams.get('days') || 7);
  if (![1,7,30].includes(days)) return null;
  const today = Math.floor((Date.now()+28800000)/86400000);
  const {results} = await db.prepare('SELECT site,kind,sum(n) AS n,sum(ms) AS ms FROM media_quality ' +
    'WHERE day BETWEEN ? AND ? GROUP BY site,kind ORDER BY site,kind').bind(today-days+1,today).all();
  const first=today-days+1,slot=Math.floor(Date.now()/300000);
  const start=first*288-96;
  const [stats,invoices,alerts]=await Promise.all([
    db.prepare('SELECT CAST((slot+96)/288 AS INTEGER) day,site,route,sum(n) n,sum(ok) ok,sum(ms) ms,sum(slow) slow,sum(priced) priced,sum(micros) micros FROM media_window '+
      'WHERE slot BETWEEN ? AND ? GROUP BY day,site,route').bind(start,slot).all(),
    db.prepare('SELECT day,site,micros FROM media_invoice WHERE day BETWEEN ? AND ?').bind(first,today).all(),
    db.prepare('SELECT site,route,reason,n,affected,slot FROM media_alert WHERE slot BETWEEN ? AND ? ORDER BY slot DESC LIMIT 40').bind(slot-12,slot).all()
  ]);
  const daily=new Map();
  function line(day,site) {
    const key=day+'|'+site;
    if(!daily.has(key))daily.set(key,{site,day,success:0,calls:0,priced:0,micros:0,invoice:null});
    return daily.get(key);
  }
  for(const r of stats.results){
    if (r.route==='parsed') line(r.day,r.site).success+=r.n;
    if(r.route==='rf_media'||r.route==='rf_detail'){
      const item=line(r.day,r.site);
      item.calls+=r.n; item.priced+=r.priced; item.micros+=r.micros;
    }
  }
  for(const r of invoices.results)line(r.day,r.site).invoice=r.micros;
  const cost=new Map();
  for(const d of daily.values()){
    if(!billable.has(d.site))continue;
    if(!cost.has(d.site))cost.set(d.site,{site:d.site,success:0,calls:0,unpriced:0,micros:0,manualDays:0});
    const c=cost.get(d.site);
    c.success+=d.success;c.calls+=d.calls;
    if(d.invoice!==null){c.micros+=d.invoice;c.manualDays++;}
    else { c.unpriced+=d.calls-d.priced;c.micros+=d.micros; }
  }
  const alertsByKey=new Map();
  for (const item of alerts.results) {
    const key=[item.site,item.route,item.reason].join('.');
    if(!alertsByKey.has(key))alertsByKey.set(key,item);
  }
  return {ok:true,days,today,rows:results,costs:Array.from(cost.values()),alerts:Array.from(alertsByKey.values())};
}

const billable=new Set(['alljiexi','douyin','xiaohongshu','bilibili','kuaishou','youtube','ins']);
export async function setInvoice(db,body) {
  if(!body || typeof body!=='object')return false;
  const {site,date,points}=body;
  if(!billable.has(site) || typeof date!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      typeof points!=='string' || !/^(0|[1-9]\d{0,6})(\.\d{1,6})?$/.test(points))return false;
  const day=Date.parse(date+'T00:00:00Z')/86400000,now=Date.now();
  const today=Math.floor((now+28800000)/86400000);
  if(!Number.isInteger(day) || day>=today || day<today-29 || new Date(day*86400000).toISOString().slice(0,10)!==date)return false;
  const [units,fraction='']=points.split('.');
  const micros=Number(units)*1000000+Number(fraction.padEnd(6,'0'));
  await db.prepare('INSERT INTO media_invoice(day,site,micros,edited) VALUES(?,?,?,?) ON CONFLICT(day,site) '+
    'DO UPDATE SET micros=excluded.micros,edited=excluded.edited').bind(day,site,micros,now).run();
  return true;
}
