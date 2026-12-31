// Exercise checked-in Workers with in-memory D1 and local responses only.
// Run alongside the sibling site checkouts with node --test shared/backend/sites.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { setImmediate as flush } from 'node:timers/promises';
import { sqliteD1 } from '../../../bilibilishipinjiexitest/test/helpers/d1.mjs';

const origin = 'https://site.example';
const app = async folder => (await import('../../../' + folder + '/_worker.js')).default;
const douyin = await app('douyinqushuiyintest');
const kuaishou = await app('kuaishoujiexi');
const xhs = await app('xiaohongshuqushuiyintest');
const bili = await app('bilibilishipinjiexitest');
const sites = [
  ['Douyin', douyin, 'https://www.douyin.com/video/7300000000000000001', 'v.douyinvod.com'],
  ['Kuaishou', kuaishou, 'https://www.kuaishou.com/short-video/3xabcdefghijk', 'v.kwaicdn.com'],
  ['XHS', xhs, 'https://www.xiaohongshu.com/explore/0123456789abcdef01234567', 'v.xhscdn.com'],
  ['Bilibili', bili, 'https://www.bilibili.com/video/BV1xx411c7mD', 'v.bilivideo.com'],
];
function fixture(worker, extra) {
  const env = { PARSE_DB: sqliteD1(), REDFOX_API_KEY: 'fixture', TURNSTILE_SECRET_KEY: 'fixture', ...extra };
  const jobs = [];
  const ctx = { waitUntil(task) { jobs.push(task); } };
  async function send(path, opts = {}) {
    const request = new Request(origin + path, {
      ...opts,
      headers: { 'cf-connecting-ip': '192.0.2.1', 'content-type': 'application/json', origin, ...opts.headers },
    });
    const response = await worker.fetch(request, env, ctx);
    while (jobs.length) await jobs.shift();
    return response;
  }
  return { send, env, db: env.PARSE_DB?.db };
}

for (const [name, worker, link, host] of sites) {
  const mediaPath = worker === xhs ? '/api/media' : '/api/dl';
  const source = 'https://' + host + '/video';
  const media = url => mediaPath + '?url=' + encodeURIComponent(url);
  test(name + ' validates each download hop and never follows an unapproved location', async t => {
    const { send } = fixture(worker);
    const status = worker === xhs ? 403 : 400;
    let location;
    const mock = t.mock.method(globalThis, 'fetch', async () =>
      new Response(null, { status: 302, headers: { location } }));
    const invalid = [
      'https://user:secret@' + host, 'https://' + host + ':8443', 'http://' + host,
      'https://' + host + '.example', 'https://elsewhere.example/',
    ];
    for (const target of invalid) {
      assert.equal((await send(media(target))).status, status);
      location = target;
      assert.equal((await send(media(source))).status, status);
    }
    assert.equal(mock.mock.callCount(), invalid.length);
    for (const { arguments: [url, init] } of mock.mock.calls) {
      assert.equal(url, source);
      assert.equal(init.redirect, 'manual');
      assert.ok(init.signal);
    }
  });
  test(name + ' keeps the watchdog active through a stalled response body', async t => {
    const { send, db } = fixture(worker);
    const ctrl = new AbortController();
    const timeout = AbortSignal.timeout;
    t.mock.method(AbortSignal, 'timeout', ms => ms >= 90000 ? ctrl.signal : timeout(ms));
    let cancelled = false;
    t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
      cancel() { cancelled = true; },
    })));
    const response = await send(media(source));
    assert.equal(response.status, 200);
    const read = response.body.getReader().read();
    ctrl.abort(new Error('deadline'));
    await assert.rejects(read, /deadline/);
    assert.ok(cancelled);
    if (worker === bili) assert.equal(db.prepare("SELECT n FROM rate_counter WHERE k LIKE 'bili_media:%'").get().n, 0);
  });
  test(name + ' rejects oversized, ambiguous and unrecognized parse inputs before billing', async t => {
    const { send, db } = fixture(worker);
    const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({ success: false }));
    const post = (body, headers) => send('/api/parse', { method: 'POST', body, headers, duplex: 'half' });
    const chunked = new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array(16384)); controller.enqueue(new Uint8Array(1)); controller.close(); },
    });
    assert.equal((await post(chunked)).status, 413);
    assert.equal((await post('{}', { 'content-length': '20000' })).status, 413);
    assert.equal((await post('{')).status, 400);
    assert.equal((await post(JSON.stringify({ url: link, text: 'other' }))).status, 400);
    assert.equal((await post(JSON.stringify({ url: '没有分享链接' }))).status, 400);
    assert.equal((await send('/api/diag')).status, 404);
    if (worker === kuaishou) assert.equal((await send('/api/stats')).status, 404);
    assert.equal(mock.mock.callCount(), 0);
    const url = link.replace('https:', 'HTTPS:');
    const response = await post(JSON.stringify({ url }), { 'X-Turnstile-Token': 'fixture' });
    assert.equal(response.status, 403, await response.text());
    assert.equal(mock.mock.callCount(), 1);
    const [target, init] = mock.mock.calls[0].arguments;
    assert.equal(target, 'https://challenges.cloudflare.com/turnstile/v0/siteverify');
    assert.equal(init.redirect, 'manual');
    assert.ok(init.signal);
    assert.equal(db.prepare('SELECT count(*) AS n FROM parse_log').get().n, 0);
  });
}

test('XHS type=normal images bypass ranking and need only a single detail fetch', async t => {
  const { env, send } = fixture(xhs, { TURNSTILE_SECRET_KEY: '', TURNSTILE_DISABLED: '1' });
  const queries = t.mock.method(env.PARSE_DB, 'prepare');
  const mock = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ code: 2000, data: { title: 'image', images_list: ['https://sns-img-qc.xhscdn.com/image'] } }));
  const response = await send('/api/parse', { method: 'POST', body: JSON.stringify({ link: sites[2][2] + "?type=normal" }) });
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal((await response.json()).type, 'image');
  assert.equal(mock.mock.callCount(), 1);
  assert.ok(!queries.mock.calls.some(call => /SELECT .* FROM media_window/i.test(call.arguments[0])));
});

async function login(send) {
  const login = await send('/api/admin/login', { method: 'POST', body: JSON.stringify({ key: 'fixture' }) });
  assert.equal(login.status, 200, await login.text());
  const cookie = login.headers.get('set-cookie').split(';')[0];
  return url => send(url, { headers: { cookie } });
}
const admin = { FEEDBACK_ADMIN_KEY: 'fixture', TURNSTILE_SECRET_KEY: '', TURNSTILE_DISABLED: '1' };
test('admin totals include six unique sites and all geography pages, preferring newer atomic totals', async () => {
  const calls = [];
  const kv = {
    async get(key) {
      calls.push(key);
      if (Array.isArray(key)) return new Map(key.map(k => [k, '3']));
      return key.startsWith('stats_parse_') ? '2' : null;
    },
    async list({ cursor }) {
      return cursor ? { keys: [{ name: 'geoparse_xhs_US' }], list_complete: true } :
        { keys: [{ name: 'geoparse_douyin_CN' }], list_complete: false, cursor: 'next' };
    },
  };
  const { send, db } = fixture(bili, { ...admin, FEEDBACK_KV: kv });
  db.exec("INSERT INTO rate_counter VALUES('jx_stats:stats_parse_bilibili',4,0,1), ('jx_stats:geoparse_douyin_CN',5,0,1)");
  assert.equal((await send('/api/stats-all')).status, 403);
  const get = await login(send);
  const { sites } = await (await get('/api/stats-all')).json();
  assert.equal(sites.length, 6);
  assert.equal(new Set(sites.map(row => row.name)).size, 6);
  assert.equal(sites.reduce((n, row) => n + row.count, 0), 14);
  assert.equal(calls.filter(key => key.startsWith('stats_parse_')).length, 6);
  assert.deepEqual((await (await get('/api/geo-stats')).json()).byCountry, { CN: 5, US: 3 });
  assert.equal(calls.filter(Array.isArray).length, 2);
});
test('dashboard escapes text in cards, charts, recent history and error states', async () => {
  const { send } = fixture(douyin, admin);
  const get = await login(send);
  const page = await (await get('/dashboard')).text();
  const code = page.match(/<script>([\s\S]*?)<\/script>/)[1];
  const tag = '<example>';
  const nodes = {};
  const node = () => ({ children: [], style: {}, appendChild(n) { this.children.push(n); } });
  const document = { createElement: node, getElementById(key) { return nodes[key] ||= node(); } };
  const ctx = {
    document,
    async fetch() {
      return Response.json({ ok: true, sites: [{ name: tag, count: 1 }], byCountry: { [tag]: 1 }, items: [{ ip: tag, t: 1 }] });
    },
  };
  runInNewContext(code, ctx);
  await flush();
  for (const html of [nodes.grid.children[0].innerHTML, nodes.pieLegend.innerHTML, nodes.geoLegend.innerHTML,
    nodes.histList.children[0].innerHTML, nodes.barChart.children[0].innerHTML, nodes.geoBars.children[0].innerHTML]) {
    assert.match(html, /&lt;example&gt;/);
    assert.ok(!html.includes(tag));
  }
  ctx.fetch = async () => Response.json({ ok: false, error: tag });
  await ctx.load();
  assert.match(nodes.grid.innerHTML, /&lt;example&gt;/);
});

test('parallel admitted parses advance lifetime and geographic totals despite stale KV reads', async t => {
  // Simulate all writers observing the same pre-migration KV values.
  const kv = {
    async get(key) { return key.startsWith('stats_parse_') ? '100' : key.startsWith('geoparse_') ? '10' : '[]'; },
    async put() {},
  };
  const { send, db } = fixture(bili, { ...admin, FEEDBACK_KV: kv });
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({
    code: 2000, data: { resources: [{ type: 'video', url: 'https://v.bilivideo.com/example.mp4' }] },
  }));
  const replies = await Promise.all(Array.from({ length: 12 }, (_, i) => send('/api/parse', {
    method: 'POST',
    body: JSON.stringify({ url: sites[3][2] }),
    headers: { 'cf-connecting-ip': '192.0.2.' + (i + 1), 'X-Device-Id': '00000000-1234-4000-8000-0123456789ab' },
  })));
  assert.ok(replies.every(response => response.ok));
  assert.equal(mock.mock.callCount(), 12);
  const value = key => db.prepare('SELECT n FROM rate_counter WHERE k=?').get('jx_stats:' + key).n;
  assert.equal(value('stats_parse_bilibili'), 112);
  assert.equal(value('geoparse_bilibili_XX'), 22);
  assert.equal((await (await send('/api/stats')).json()).parseCount, 112);
  assert.equal(db.prepare("SELECT count(*) AS n FROM parse_log WHERE device_id='00000000-1234-4000-8000-0123456789ab'").get().n, 12);
});

// Cross midnight while storage is reading the holiday's last counter. A fresh
// limit must never be combined with the previous day's successful parses.
for (const [site, folder, limit] of [
  ['douyin', 'douyinqushuiyintest', 30], ['bilibili', 'bilibilishipinjiexitest', 30],
  ['kuaishou', 'kuaishoujiexi', 30], ['xhs', 'xiaohongshuqushuiyintest', 30],
  ['youtube', 'youtubejiexisite', 20], ['tiktok', 'Tiktokshipingjiexitest', 30],
  ['alljiexi', 'alljiexi', 30],
]) {
  test(site + ' refreshes the count when a quota read crosses Beijing midnight', async t => {
    const path = site === 'kuaishou' ? '/api/quota' : '/api/parse-quota';
    const request = new Request(origin + path, { headers: { 'cf-connecting-ip': '192.0.2.12' } });
    const keys = [];
    const env = { PARSE_DB: {
      prepare() { return { bind(key) { return { async first() {
        keys.push(key);
        t.mock.timers.tick(100);
        return { n: key.endsWith('2027-01-01') ? 45 : 2 };
      } }; } }; },
    } };
    const pages = site === 'tiktok' || site === 'alljiexi';
    const handler = pages
      ? (await import('../../../' + folder + '/functions/api/parse-quota.js')).onRequestGet
      : (await app(folder)).fetch;
    t.mock.timers.enable({ apis:['Date'], now:Date.parse('2027-01-01T23:59:59.950+08:00') });
    const result = pages ? await handler({ request, env }) : await handler(request, env, {waitUntil(){}});
    assert.equal(result.status, 200);
    const value = await result.json();
    assert.equal(value.limit, limit);
    assert.equal(value.used, 2);
    assert.equal(value.remaining, limit - 2);
    assert.deepEqual(keys.map(key => key.slice(-10)), ['2027-01-01', '2027-01-02']);
  });
}
