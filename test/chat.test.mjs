import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiveChat } from '../shared/live-chat.js';
import { makeChatEnv, call, login } from './helpers.mjs';

const VALID_PNG = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13]);
const VALID_MP4 = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6F, 0x6D]);

function makeVisitorReq(path, { method = 'GET', body, token, cookie, headers = {}, ip = '198.51.100.7', omitOrigin = false } = {}) {
  const h = new Headers({ 'cf-connecting-ip': ip, ...headers });
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  if (body !== undefined && !isForm && !h.has('content-type')) h.set('content-type', 'application/json');
  if (body !== undefined && !omitOrigin && !h.has('origin')) h.set('origin', 'https://xiaohongshuqushuiyin.pages.dev');
  if (token) h.set('X-Chat-Token', token);
  if (cookie) h.set('Cookie', cookie);
  const reqBody = body === undefined ? undefined : isForm || typeof body === 'string' ? body : JSON.stringify(body);
  return new Request('https://xiaohongshuqushuiyin.pages.dev' + path, { method, headers: h, body: reqBody });
}

test('完整在线对话闭环：访客发起 → 后台在线心跳与回复 → Cookie 鉴权读图 → 删除清理 R2', async () => {
  const { env: baseEnv } = makeChatEnv();
  const env = { ...baseEnv, TURNSTILE_DISABLED: '1' };
  const cookie = await login(env);
  const lc = createLiveChat('xiaohongshu');

  // 1. 管理员未发心跳前，访客看到离线
  const st0 = await (await lc.handle(makeVisitorReq('/api/chat/status'), env)).json();
  assert.equal(st0.ok, true);
  assert.equal(st0.adminOnline, false);
  assert.equal(st0.adminLastSeenMinutesAgo, null);

  // 2. 管理员拉取会话带 active=1 后，访客看到在线
  const sess0 = await (await call(env, '/api/chat/sessions?active=1', { cookie })).json();
  assert.equal(sess0.ok, true);
  assert.equal(sess0.items.length, 0);
  const st1 = await (await lc.handle(makeVisitorReq('/api/chat/status'), env)).json();
  assert.equal(st1.adminOnline, true);
  assert.equal(st1.adminLastSeenMinutesAgo, 0);

  // 3. 访客发第一条消息（自动建会话 + 下发 token 与 HttpOnly Cookie；跨站 page 被归一为本站）
  const sendResp = await lc.handle(makeVisitorReq('/api/chat/send', {
    method: 'POST',
    body: { body: '小红书链接解析报错了', page: 'https://evil.example/phish', deviceId: 'dev_001' },
  }), env);
  assert.equal(sendResp.status, 200);
  const visitorCookie = (sendResp.headers.get('set-cookie') || '').split(';')[0];
  assert.match(visitorCookie, /^cl_chat_auth=ch_/);
  assert.match(sendResp.headers.get('set-cookie') || '', /HttpOnly; Secure; SameSite=Strict/);
  const send1 = await sendResp.json();
  assert.equal(send1.ok, true);
  assert.match(send1.sessionId, /^ch_/);
  assert.match(send1.token, /^[a-f0-9]{48}$/);
  assert.equal(send1.message.sender, 'user');
  const { sessionId, token } = send1;

  // 错 token 不能偷看对话
  const badAuth = await lc.handle(makeVisitorReq('/api/chat/messages?sessionId=' + sessionId, { token: '0'.repeat(48) }), env);
  assert.equal(badAuth.status, 403);

  // 4. 后台看到未读=1 的会话，且 page 已被归一为本站，打开并标记已读
  const sess1 = await (await call(env, '/api/chat/sessions?active=1', { cookie })).json();
  assert.equal(sess1.items.length, 1);
  assert.equal(sess1.items[0].id, sessionId);
  assert.equal(sess1.items[0].page, 'https://xiaohongshuqushuiyin.pages.dev/');
  assert.equal(sess1.items[0].unreadAdmin, 1);
  assert.equal(sess1.summary.unread, 1);

  const msgsAdmin = await (await call(env, '/api/chat/messages?sessionId=' + sessionId + '&markRead=1', { cookie })).json();
  assert.equal(msgsAdmin.ok, true);
  assert.equal(msgsAdmin.messages.length, 1);
  assert.equal(msgsAdmin.session.unreadAdmin, 1, '读取消息本身不改变未读');
  const ack = await call(env, '/api/chat/read', { method: 'POST', cookie,
    body: { sessionId, throughId: msgsAdmin.messages[0].id } });
  assert.equal((await ack.json()).unreadAdmin, 0);

  // 5. 后台带真实 PNG 截图回复访客（伪造魔数必须被拒）
  const badFd = new FormData();
  badFd.append('sessionId', sessionId);
  badFd.append('image', new File([new TextEncoder().encode('<script>alert(1)</script>')], 'evil.png', { type: 'image/png' }));
  assert.equal((await call(env, '/api/chat/reply', { method: 'POST', body: badFd, cookie })).status, 400);

  const fd = new FormData();
  fd.append('sessionId', sessionId);
  fd.append('body', '博士收到，发你张排查截图');
  fd.append('image', new File([VALID_PNG], 'check.png', { type: 'image/png' }));
  const reply = await (await call(env, '/api/chat/reply', { method: 'POST', body: fd, cookie })).json();
  assert.equal(reply.ok, true);
  assert.equal(reply.message.sender, 'admin');
  assert.match(reply.message.attKey, /^chat\//);
  const attKey = reply.message.attKey;
  assert.ok(env.FEEDBACK_BUCKET.m.has(attKey));

  // 6. 访客状态里看到 unreadUser = 1，然后增量拉取新消息
  const st2 = await (await lc.handle(makeVisitorReq('/api/chat/status?sessionId=' + sessionId, { token }), env)).json();
  assert.equal(st2.unreadUser, 1);
  const msgsUser = await (await lc.handle(makeVisitorReq('/api/chat/messages?sessionId=' + sessionId + '&afterId=' + send1.message.id, { token }), env)).json();
  assert.equal(msgsUser.ok, true);
  assert.equal(msgsUser.messages.length, 1);
  assert.equal(msgsUser.messages[0].sender, 'admin');
  assert.equal(msgsUser.messages[0].attKey, attKey);

  // 访客凭 HttpOnly Cookie 或 Header 读取自己会话的图片；URL ?token= 不再被接受
  const fUrlToken = await lc.handle(makeVisitorReq('/api/chat/file?key=' + encodeURIComponent(attKey) + '&sid=' + sessionId + '&token=' + token), env);
  assert.equal(fUrlToken.status, 403);
  const fCookie = await lc.handle(makeVisitorReq('/api/chat/file?key=' + encodeURIComponent(attKey) + '&sid=' + sessionId, { cookie: visitorCookie }), env);
  assert.equal(fCookie.status, 200);
  assert.equal(fCookie.headers.get('content-type'), 'image/png');
  assert.equal(fCookie.headers.get('cross-origin-resource-policy'), 'same-origin');
  const fBad = await lc.handle(makeVisitorReq('/api/chat/file?key=' + encodeURIComponent(attKey) + '&sid=' + sessionId, { token: 'f'.repeat(48) }), env);
  assert.equal(fBad.status, 403);

  // 7. 后台结束对话 & 删除对话（连同 R2 截图一并删掉）
  const closeRes = await (await call(env, '/api/chat/status', { method: 'POST', body: { sessionId, status: 'closed' }, cookie })).json();
  assert.equal(closeRes.ok, true);
  assert.equal(closeRes.status, 'closed');

  const delRes = await (await call(env, '/api/chat/session', { method: 'DELETE', body: { sessionId }, cookie })).json();
  assert.equal(delRes.ok, true);
  assert.equal(delRes.files, 1);
  assert.ok(!env.FEEDBACK_BUCKET.m.has(attKey));
});

test('防渗透加固：Turnstile 强校验（fail-closed / 域名匹配 / 15 分钟通行证）、伪造魔数、无 Origin 拦截、SQL 注入与路径穿越', async () => {
  const { env: baseEnv } = makeChatEnv();
  const lc = createLiveChat('xiaohongshu');
  const realFetch = globalThis.fetch;

  // 1. 无 Origin / Sec-Fetch-Site 的裸脚本 POST 直接 403
  assert.equal((await lc.handle(makeVisitorReq('/api/chat/send', {
    method: 'POST', omitOrigin: true, body: { body: 'curl attack' },
  }), { ...baseEnv, TURNSTILE_DISABLED: '1' })).status, 403);

  // 2. 跨站 Origin 或非 JSON/multipart 格式拒绝
  assert.equal((await lc.handle(makeVisitorReq('/api/chat/send', {
    method: 'POST', headers: { origin: 'https://evil.example' }, body: { body: 'csrf' },
  }), { ...baseEnv, TURNSTILE_DISABLED: '1' })).status, 403);
  assert.equal((await lc.handle(makeVisitorReq('/api/chat/send', {
    method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'plain',
  }), { ...baseEnv, TURNSTILE_DISABLED: '1' })).status, 415);

  // 3. Content-Length 超限前置 413
  assert.equal((await lc.handle(makeVisitorReq('/api/chat/send', {
    method: 'POST', headers: { 'content-length': '999999' }, body: { body: 'hi' },
  }), { ...baseEnv, TURNSTILE_DISABLED: '1' })).status, 413);

  // 4. 伪造图片/视频魔数（HTML/SVG 伪装成 image/png 或 video/mp4）一律 400
  const fakePngFd = new FormData();
  fakePngFd.append('body', 'look');
  fakePngFd.append('image', new File([new TextEncoder().encode('<html><script>alert(1)</script></html>')], 'x.png', { type: 'image/png' }));
  assert.equal((await lc.handle(makeVisitorReq('/api/chat/send', { method: 'POST', body: fakePngFd }), { ...baseEnv, TURNSTILE_DISABLED: '1' })).status, 400);

  const fakeMp4Fd = new FormData();
  fakeMp4Fd.append('image', new File([new TextEncoder().encode('<svg onload=alert(1)>')], 'v.mp4', { type: 'video/mp4' }));
  assert.equal((await lc.handle(makeVisitorReq('/api/chat/send', { method: 'POST', body: fakeMp4Fd }), { ...baseEnv, TURNSTILE_DISABLED: '1' })).status, 400);

  // 5. 合法 MP4 魔数放行
  const okMp4Fd = new FormData();
  okMp4Fd.append('body', '录屏');
  okMp4Fd.append('image', new File([VALID_MP4], 'demo\u202e.mp4', { type: 'video/mp4' }));
  const mp4Res = await lc.handle(makeVisitorReq('/api/chat/send', { method: 'POST', body: okMp4Fd, ip: '198.51.100.88' }), { ...baseEnv, TURNSTILE_DISABLED: '1' });
  assert.equal(mp4Res.status, 200);
  const mp4J = await mp4Res.json();
  assert.ok(!mp4J.message.attName.includes('\u202e'), 'BiDi 控制符必须被剥离');

  // 6. 路径穿越与 SQL 注入探测被拦截
  assert.equal((await lc.handle(makeVisitorReq('/api/chat/file?key=chat/ch_abc1234/../../secret&sid=ch_abc1234'), { ...baseEnv, TURNSTILE_DISABLED: '1' })).status, 400);
  assert.equal((await lc.handle(makeVisitorReq("/api/chat/messages?sessionId=' OR 1=1 --"), { ...baseEnv, TURNSTILE_DISABLED: '1' })).status, 403);

  // 7. Turnstile 强校验：未配密钥 fail-closed 503；缺 token 400；跨站 hostname 403；通过后 15 分钟同 IP 免重复验证
  const strictEnv = { ...baseEnv, TURNSTILE_DISABLED: '' };
  assert.equal((await lc.handle(makeVisitorReq('/api/chat/send', {
    method: 'POST', body: { body: 'no secret' }, ip: '198.51.100.99',
  }), strictEnv)).status, 503);

  const tsEnv = { ...strictEnv, TURNSTILE_SECRET_KEY: 'sec-test' };
  const rNoTok = await lc.handle(makeVisitorReq('/api/chat/send', {
    method: 'POST', body: { body: 'no token' }, ip: '198.51.100.99',
  }), tsEnv);
  assert.equal(rNoTok.status, 400);
  assert.equal((await rNoTok.json()).code, 'HUMAN_REQUIRED');

  let tsMock = { success: true, hostname: 'other-site.pages.dev' };
  let verifyCalls = 0;
  globalThis.fetch = async (u) => {
    if (String(u).includes('turnstile/v0/siteverify')) {
      verifyCalls++;
      return Response.json(tsMock);
    }
    return realFetch(u);
  };
  try {
    // 跨站域名 token 被拒绝
    const rWrongHost = await lc.handle(makeVisitorReq('/api/chat/send', {
      method: 'POST', headers: { 'X-Turnstile-Token': 'tok-1' }, body: { body: 'wrong host' }, ip: '198.51.100.99',
    }), tsEnv);
    assert.equal(rWrongHost.status, 403);
    assert.equal((await rWrongHost.json()).code, 'HUMAN_FAILED');

    // 本站域名 token 放行，并签发 15 分钟通行证
    tsMock = { success: true, hostname: 'xiaohongshuqushuiyin.pages.dev' };
    const rPass1 = await lc.handle(makeVisitorReq('/api/chat/send', {
      method: 'POST', headers: { 'X-Turnstile-Token': 'tok-ok' }, body: { body: '你好博士' }, ip: '198.51.100.99',
    }), tsEnv);
    assert.equal(rPass1.status, 200);
    const j1 = await rPass1.json();
    assert.equal(j1.humanVerified, true);
    assert.equal(verifyCalls, 2);

    // 同一会话 + 同 IP 15 分钟内发第二条（间隔 > 1.2s 用不同时间戳或新建 now）无需重新验 Turnstile
    const stAfter = await (await lc.handle(makeVisitorReq('/api/chat/status?sessionId=' + j1.sessionId, { token: j1.token, ip: '198.51.100.99' }), tsEnv)).json();
    assert.equal(stAfter.humanRequired, true);
    assert.equal(stAfter.humanVerified, true);

    // 换 IP 后通行证失效，必须重新验证
    const rDiffIp = await lc.handle(makeVisitorReq('/api/chat/send', {
      method: 'POST', token: j1.token, body: { sessionId: j1.sessionId, body: '换IP了' }, ip: '198.51.100.100',
    }), tsEnv);
    assert.equal(rDiffIp.status, 400);
    assert.equal((await rDiffIp.json()).code, 'HUMAN_REQUIRED');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('站长自然离线和退出登录后仍可显示上次在线时间', async () => {
  const { env, db } = makeChatEnv();
  const cookie = await login(env);
  const now = Date.now();
  const chat = createLiveChat('xiaohongshu', { now: () => now });
  const age = 125 * 60000;
  await db.prepare("INSERT INTO chat_presence (k, last_seen) VALUES ('admin', ?)").bind(now - age).run();
  const status = async () => (await chat.handle(makeVisitorReq('/api/chat/status'), env)).json();
  let snapshot = await status();
  assert.equal(snapshot.adminOnline, false);
  assert.equal(snapshot.adminLastSeenMinutesAgo, 125);

  await db.prepare("UPDATE chat_presence SET last_seen = ? WHERE k = 'admin'").bind(now).run();
  assert.equal((await status()).adminOnline, true);
  const logout = await call(env, '/api/logout', { method: 'POST', body: {}, cookie });
  assert.equal(logout.status, 200);
  snapshot = await status();
  assert.equal(snapshot.adminOnline, false);
  assert.equal(snapshot.adminLastSeenMinutesAgo, 0);
});

test('桌宠素材上传校验：只收合法 WebP，且可通过解析站 /api/pet/ 读取', async () => {
  const { env } = makeChatEnv();
  const cookie = await login(env);
  const lc = createLiveChat('xiaohongshu');

  const webpHeader = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x58]);
  const fd = new FormData();
  fd.append('files', new File([webpHeader], 'idle.webp', { type: 'image/webp' }));
  const up = await (await call(env, '/api/pet/upload', { method: 'POST', body: fd, cookie })).json();
  assert.equal(up.ok, true);
  assert.equal(up.uploaded[0].name, 'idle.webp');

  // 非 WebP 字节被拒
  const badFd = new FormData();
  badFd.append('files', new File([new TextEncoder().encode('<svg/>')], 'idle.webp', { type: 'image/webp' }));
  assert.equal((await call(env, '/api/pet/upload', { method: 'POST', body: badFd, cookie })).status, 400);

  // 解析站同源读取桌宠素材
  const petResp = await lc.handle(makeVisitorReq('/api/pet/idle.webp'), env);
  assert.equal(petResp.status, 200);
  assert.equal(petResp.headers.get('content-type'), 'image/webp');
  assert.equal((await lc.handle(makeVisitorReq('/api/pet/evil.webp'), env)).status, 404);
});

test('Instagram 与 X 在线反馈分别显示并按站点筛选', async () => {
  const { env } = makeChatEnv();
  const cookie = await login(env);
  for (const [site, ip] of [['ins', '198.51.100.1'], ['x', '198.51.100.2']]) {
    const req = makeVisitorReq('/api/chat/send', { method: 'POST', ip, body: { body: '反馈' } });
    const res = await createLiveChat(site).handle(req, { ...env, TURNSTILE_DISABLED: '1' });
    assert.equal(res.status, 200);
  }
  for (const [site, label] of [['ins', 'Instagram'], ['x', 'X']]) {
    const result = await (await call(env, '/api/chat/sessions?site=' + site, { cookie })).json();
    assert.deepEqual(result.items.map(item => item.siteLabel), [label]);
  }
});

test('共享模板首发确认复用原令牌验证和回执，不额外扣减三种额度', async t => {
  const { db, env } = makeChatEnv();
  t.after(() => db.db.close());
  const chat = createLiveChat('xiaohongshu');
  const prepare = await chat.handle(makeVisitorReq('/api/chat/prepare', { method: 'POST', body: {} }), env);
  const cookie = prepare.headers.get('Set-Cookie').split(';')[0];
  const body = new FormData();
  body.set('image', new File([VALID_PNG], 'test.png', { type: 'image/png' }));
  const send = cookie => chat.handle(makeVisitorReq('/api/chat/send', {
    cookie, method: 'POST', body, headers: { 'Idempotency-Key': 'retry-first', 'X-Chat-First': '1' },
  }), env);
  const first = await (await send(cookie)).json();
  assert.ok(first.sessionId);
  assert.equal(first.token, undefined);
  const counters = () => db.db.prepare("SELECT k,n,last FROM rate_counter WHERE k LIKE 'chat%' ORDER BY k").all();
  const before = counters();
  assert.equal(before.length, 3);
  assert.equal((await send('')).status, 409);
  const replay = await send(cookie);
  assert.deepEqual((await replay.json()).message, first.message);
  const messages = await chat.handle(makeVisitorReq('/api/chat/messages?sessionId=' + first.sessionId, {
    cookie: replay.headers.get('Set-Cookie'),
  }), env);
  assert.equal((await messages.json()).messages.length, 1);
  assert.deepEqual(counters(), before);
});
