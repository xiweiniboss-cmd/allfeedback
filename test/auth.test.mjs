import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, makeChatEnv, call, login, ADMIN_KEY, ORIGIN } from './helpers.mjs';
import { handleApi } from '../lib/app.js';

test('未登录：/api/me 返回 admin=false，其余接口 401', async () => {
  const { env } = makeEnv();
  const me = await (await call(env, '/api/me')).json();
  assert.equal(me.admin, false);
  assert.equal(me.configured, true);
  for (const [p, m] of [
    ['/api/chat/sessions', 'GET'],
    ['/api/chat/messages?sessionId=ch_demo_001', 'GET'],
    ['/api/file?key=chat/ch_demo_001/1.png', 'GET'],
    ['/api/pet/status', 'GET'],
  ]) {
    assert.equal((await call(env, p, { method: m })).status, 401, p);
  }
  assert.equal((await call(env, '/api/chat/reply', { method: 'POST', body: { sessionId: 'ch_demo_001', body: 'hi' } })).status, 401);
  assert.equal((await call(env, '/api/chat/session', { method: 'DELETE', body: { sessionId: 'ch_demo_001' } })).status, 401);
});

test('登录成功：HttpOnly Secure SameSite=Strict 12 小时 Cookie，之后可访问', async () => {
  const { env } = makeChatEnv();
  const r = await call(env, '/api/login', { method: 'POST', body: { key: ADMIN_KEY } });
  assert.equal(r.status, 200);
  const sc = r.headers.get('set-cookie');
  assert.match(sc, /^af_admin=\d+\.[A-Za-z0-9_-]+;/);
  for (const flag of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Max-Age=43200', 'Path=/']) assert.ok(sc.includes(flag), flag);
  assert.ok(!sc.includes(ADMIN_KEY), 'cookie 里不能有明文密码');
  const cookie = sc.split(';')[0];
  assert.equal((await (await call(env, '/api/me', { cookie })).json()).admin, true);
  assert.equal((await call(env, '/api/chat/sessions', { cookie })).status, 200);
});

test('登录只接受 JSON + 同源 POST', async () => {
  const { env } = makeEnv();
  assert.equal((await call(env, '/api/login')).status, 405);
  assert.equal((await call(env, '/api/login', { method: 'POST', body: 'key=' + ADMIN_KEY, headers: { 'content-type': 'application/x-www-form-urlencoded' } })).status, 415);
  assert.equal((await call(env, '/api/login', { method: 'POST', body: { key: ADMIN_KEY }, headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await call(env, '/api/login', { method: 'POST', body: { key: ADMIN_KEY }, headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
  assert.equal((await call(env, '/api/login', { method: 'POST', body: { key: ADMIN_KEY }, headers: { 'sec-fetch-site': 'same-origin', origin: ORIGIN } })).status, 200);
});

test('伪造 / 过期 / 其他密钥签名的 Cookie 无效；URL 上的 ?key= 无效', async () => {
  const { env } = makeEnv();
  const exp = Math.floor(Date.now() / 1000) + 3600;
  assert.equal((await call(env, '/api/chat/sessions', { cookie: 'af_admin=' + exp + '.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' })).status, 401);
  assert.equal((await call(env, '/api/chat/sessions?key=' + ADMIN_KEY)).status, 401);
  const other = makeEnv({ FEEDBACK_ADMIN_KEY: 'another-key' }).env;
  const lr = await call(other, '/api/login', { method: 'POST', body: { key: 'another-key' } });
  const otherCookie = lr.headers.get('set-cookie').split(';')[0];
  assert.equal((await call(env, '/api/chat/sessions', { cookie: otherCookie })).status, 401);
  const real = await login(env);
  const sig = real.split('.')[1];
  const expired = 'af_admin=' + (Math.floor(Date.now() / 1000) - 10) + '.' + sig;
  assert.equal((await call(env, '/api/chat/sessions', { cookie: expired })).status, 401);
});

test('密码错误 10 次后按 IP（IPv6 按 /64）锁定，所有域名共用一个计数', async () => {
  const { env } = makeEnv();
  for (let i = 0; i < 10; i++) {
    const r = await call(env, '/api/login', { method: 'POST', body: { key: 'wrong' }, ip: '2001:db8:1:2::' + (i + 1) });
    assert.equal(r.status, 403);
  }
  const locked = await call(env, '/api/login', { method: 'POST', body: { key: ADMIN_KEY }, ip: '2001:db8:1:2:ffff::9' });
  assert.equal(locked.status, 429);
  const k = [...env.FEEDBACK_KV.m.keys()].find((x) => x.startsWith('admfail_'));
  assert.equal(k, 'admfail_allfeedback_2001:db8:1:2::/64');
  const req = new Request('https://abc123.allfeedback.pages.dev/api/login', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://abc123.allfeedback.pages.dev', 'cf-connecting-ip': '2001:db8:1:2::77' }, body: JSON.stringify({ key: ADMIN_KEY }) });
  assert.equal((await handleApi(req, env)).status, 429);
  const put = env.FEEDBACK_KV.log.find((x) => x[0] === 'put' && x[1] === k);
  assert.equal(put[2].expirationTtl, 900);
  assert.equal((await call(env, '/api/login', { method: 'POST', body: { key: ADMIN_KEY }, ip: '2001:db8:9:9::1' })).status, 200);
});

test('没配置密码时拒绝登录', async () => {
  const { env } = makeEnv({ FEEDBACK_ADMIN_KEY: '' });
  assert.equal((await call(env, '/api/login', { method: 'POST', body: { key: '' } })).status, 500);
  assert.equal((await (await call(env, '/api/me')).json()).configured, false);
});

test('退出登录：同源 POST 清除 Cookie 并下线心跳', async () => {
  const { env, db } = makeChatEnv();
  const cookie = await login(env);
  await call(env, '/api/chat/sessions?active=1', { cookie });
  const before = await db.prepare("SELECT last_seen FROM chat_presence WHERE k = 'admin'").first();
  assert.ok(before.last_seen > 0);
  // 未登录退出不能把管理员在线状态清零
  const anonOut = await call(env, '/api/logout', { method: 'POST', body: {} });
  assert.equal(anonOut.status, 200);
  const stillOn = await db.prepare("SELECT last_seen FROM chat_presence WHERE k = 'admin'").first();
  assert.ok(stillOn.last_seen > 0);
  // 已登录退出才清除 Cookie、下线心跳，并立即服务端吊销旧 Cookie（防重放）
  const r = await call(env, '/api/logout', { method: 'POST', body: {}, cookie });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('set-cookie'), /af_admin=; .*Max-Age=0/);
  const after = await db.prepare("SELECT last_seen FROM chat_presence WHERE k = 'admin'").first();
  assert.equal(after.last_seen, -stillOn.last_seen);
  assert.equal((await call(env, '/api/chat/sessions', { cookie })).status, 401, '旧 Cookie 登出后必须立刻失效');
  // 同秒重新登录签发全新 Cookie，不误杀新会话，旧 Cookie 仍保持吊销
  const freshCookie = await login(env);
  assert.notEqual(freshCookie, cookie);
  assert.equal((await call(env, '/api/chat/sessions', { cookie: freshCookie })).status, 200);
  assert.equal((await call(env, '/api/chat/sessions', { cookie })).status, 401);
  assert.equal((await call(env, '/api/logout', { method: 'POST', body: {}, headers: { origin: 'https://evil.example' } })).status, 403);
});

test('登录防渗透：裸脚本无 Origin 拦截、超大包 413、类型混淆/畸形 JSON 400、缺 IP 或存储故障 fail-closed 503', async () => {
  const { env } = makeChatEnv();
  // 无 Origin 且无 Sec-Fetch-Site 的裸 POST 拒绝
  const bare = new Request(ORIGIN + '/api/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.1' },
    body: JSON.stringify({ key: ADMIN_KEY }),
  });
  assert.equal((await handleApi(bare, env)).status, 403);

  // Content-Length 超限与流式 chunked 超限 -> 413
  assert.equal((await call(env, '/api/login', { method: 'POST', body: { key: 'a' }, headers: { 'content-length': '99999' } })).status, 413);
  const bigStream = new ReadableStream({ start(c) { c.enqueue(new Uint8Array(8192)); c.close(); } });
  const bigReq = new Request(ORIGIN + '/api/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN, 'cf-connecting-ip': '198.51.100.2' },
    body: bigStream,
    duplex: 'half',
  });
  assert.equal((await handleApi(bigReq, env)).status, 413);

  // 畸形 JSON / 数组 / 类型混淆 / 空密码 / 超长密码 -> 400
  for (const raw of ['{bad', '[]', JSON.stringify({ key: '' }), JSON.stringify({ key: ['x'] }), JSON.stringify({ key: { a: 1 } }), JSON.stringify({ key: 'x'.repeat(257) })]) {
    assert.equal((await call(env, '/api/login', { method: 'POST', body: raw, ip: '198.51.100.3' })).status, 400, raw.slice(0, 30));
  }
  // 缺 IP / 非法 IP -> 503 fail-closed
  assert.equal((await call(env, '/api/login', { method: 'POST', body: { key: ADMIN_KEY }, ip: '' })).status, 503);
  assert.equal((await call(env, '/api/login', { method: 'POST', body: { key: ADMIN_KEY }, ip: 'not-an-ip' })).status, 503);
  // 既无 D1 又无 KV -> 503 fail-closed
  assert.equal((await call({ FEEDBACK_ADMIN_KEY: ADMIN_KEY, TURNSTILE_DISABLED: '1' }, '/api/login', { method: 'POST', body: { key: ADMIN_KEY }, ip: '198.51.100.4' })).status, 503);
  // D1 故障 -> 503 fail-closed（不静默放行）
  const brokenD1 = makeEnv({ PARSE_DB: { prepare() { throw new Error('D1 down'); } } }).env;
  assert.equal((await call(brokenD1, '/api/login', { method: 'POST', body: { key: ADMIN_KEY }, ip: '198.51.100.5' })).status, 503);
  // KV 降级路径读写故障 -> 503 fail-closed
  const brokenKv = makeEnv({ FEEDBACK_KV: { async get() { throw new Error('KV down'); }, async put() { throw new Error('KV down'); } } }).env;
  assert.equal((await call(brokenKv, '/api/login', { method: 'POST', body: { key: ADMIN_KEY }, ip: '198.51.100.6' })).status, 503);
});

test('D1 原子防爆破：并发 20 次只验密 10 次、其余 429 带 Retry-After；登录成功清零单 IP 计数；全局防分布式爆破', async () => {
  const { env } = makeChatEnv();
  const rs = await Promise.all(Array.from({ length: 20 }, () =>
    call(env, '/api/login', { method: 'POST', body: { key: 'wrong-pass' }, ip: '198.51.100.20' })
  ));
  assert.equal(rs.filter((r) => r.status === 403).length, 10);
  const blocked = rs.filter((r) => r.status === 429);
  assert.equal(blocked.length, 10);
  assert.ok(Number(blocked[0].headers.get('retry-after')) > 0);
  // 锁定后连正确密码也拒
  assert.equal((await call(env, '/api/login', { method: 'POST', body: { key: ADMIN_KEY }, ip: '198.51.100.20' })).status, 429);

  // 另一 IP 错 5 次后输对密码，单 IP 计数被清零
  for (let i = 0; i < 5; i++) assert.equal((await call(env, '/api/login', { method: 'POST', body: { key: 'bad' }, ip: '198.51.100.21' })).status, 403);
  assert.equal((await call(env, '/api/login', { method: 'POST', body: { key: ADMIN_KEY }, ip: '198.51.100.21' })).status, 200);
  for (let i = 0; i < 6; i++) assert.equal((await call(env, '/api/login', { method: 'POST', body: { key: 'bad' }, ip: '198.51.100.21' })).status, 403);

  // 全局分布式爆破上限：不同 IP 累计错满 60 次后，全新 IP 也被 429 拦截
  const { env: env2 } = makeChatEnv();
  for (let i = 0; i < 60; i++) {
    const ip = '203.0.113.' + (1 + Math.floor(i / 5));
    assert.equal((await call(env2, '/api/login', { method: 'POST', body: { key: 'bad' }, ip })).status, 403);
  }
  const gBlock = await call(env2, '/api/login', { method: 'POST', body: { key: ADMIN_KEY }, ip: '203.0.113.250' });
  assert.equal(gBlock.status, 429);
  assert.ok(Number(gBlock.headers.get('retry-after')) > 0);
});

test('登录 Turnstile 人机验证：未配密钥 fail-closed 503、缺 token 400、错域名/错 action 403、不消耗失败次数、通过后正常登录', async () => {
  const { env: noTs } = makeChatEnv({ TURNSTILE_DISABLED: '' });
  const k0 = await (await call(noTs, '/api/turnstile-key')).json();
  assert.deepEqual(k0, { ok: true, siteKey: '', required: true });
  assert.deepEqual((await (await call(noTs, '/api/me')).json()).turnstile, { siteKey: '', required: true });
  assert.equal((await call(noTs, '/api/login', { method: 'POST', body: { key: ADMIN_KEY }, ip: '198.51.100.50' })).status, 503);

  const { env } = makeChatEnv({ TURNSTILE_DISABLED: '', TURNSTILE_SITE_KEY: 'pub-af', TURNSTILE_SECRET_KEY: 'sec-af' });
  const k1Res = await call(env, '/api/turnstile-key');
  const k1Text = await k1Res.text();
  assert.deepEqual(JSON.parse(k1Text), { ok: true, siteKey: 'pub-af', required: true });
  assert.ok(!k1Text.includes('sec-af'), '绝不泄露 secret');
  const identity = await call(env, '/api/me');
  assert.equal(identity.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await identity.json(), {
    ok: true, admin: false, configured: true, turnstile: { siteKey: 'pub-af', required: true }
  });

  // 缺 token -> 400 HUMAN_REQUIRED
  const rMiss = await call(env, '/api/login', { method: 'POST', body: { key: 'wrong' }, ip: '198.51.100.51' });
  assert.equal(rMiss.status, 400);
  assert.equal((await rMiss.json()).code, 'HUMAN_REQUIRED');

  const realFetch = globalThis.fetch;
  let mockResp = { success: true, hostname: 'evil.pages.dev', action: 'login' };
  globalThis.fetch = async (u) => {
    if (String(u).includes('turnstile/v0/siteverify')) return Response.json(mockResp);
    return realFetch(u);
  };
  try {
    // 跨站 hostname -> 403 HUMAN_FAILED
    let r = await call(env, '/api/login', { method: 'POST', body: { key: ADMIN_KEY, turnstile: 'tok-1' }, ip: '198.51.100.51' });
    assert.equal(r.status, 403);
    assert.equal((await r.json()).code, 'HUMAN_FAILED');

    // 错误 action -> 403 HUMAN_FAILED
    mockResp = { success: true, hostname: 'allfeedback.pages.dev', action: 'parse' };
    r = await call(env, '/api/login', { method: 'POST', body: { key: ADMIN_KEY, turnstile: 'tok-2' }, ip: '198.51.100.51' });
    assert.equal(r.status, 403);
    assert.equal((await r.json()).code, 'HUMAN_FAILED');

    // 确认未过人机验证的请求不会消耗 D1 失败计数（防锁号 DoS）
    const cnt = await env.PARSE_DB.prepare("SELECT n FROM rate_counter WHERE k = 'af_fail:global'").first();
    assert.equal(cnt, null);

    // 域名与 action 均匹配 -> 放行并登录成功
    mockResp = { success: true, hostname: 'allfeedback.pages.dev', action: 'login' };
    r = await call(env, '/api/login', { method: 'POST', body: { key: ADMIN_KEY, turnstile: 'tok-ok' }, ip: '198.51.100.51' });
    assert.equal(r.status, 200);
    assert.match(r.headers.get('set-cookie') || '', /^af_admin=/);
  } finally {
    globalThis.fetch = realFetch;
  }
});
