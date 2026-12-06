import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiveChat } from '../shared/live-chat.js';
import { makeChatEnv, call, login } from './helpers.mjs';

function makeVisitorReq(path, { method = 'GET', body, token, headers = {}, ip = '198.51.100.7' } = {}) {
  const h = new Headers({ 'cf-connecting-ip': ip, ...headers });
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  if (body !== undefined && !isForm && !h.has('content-type')) h.set('content-type', 'application/json');
  if (body !== undefined && !h.has('origin')) h.set('origin', 'https://xiaohongshuqushuiyin.pages.dev');
  if (token) h.set('X-Chat-Token', token);
  const reqBody = body === undefined ? undefined : isForm || typeof body === 'string' ? body : JSON.stringify(body);
  return new Request('https://xiaohongshuqushuiyin.pages.dev' + path, { method, headers: h, body: reqBody });
}

test('完整在线对话闭环：访客发起 → 后台在线心跳与回复 → 访客拉取 → 发图 → 删除清理 R2', async () => {
  const { env } = makeChatEnv();
  const cookie = await login(env);
  const lc = createLiveChat('xiaohongshu');

  // 1. 管理员未发心跳前，访客看到离线
  const st0 = await (await lc.handle(makeVisitorReq('/api/chat/status'), env)).json();
  assert.equal(st0.ok, true);
  assert.equal(st0.adminOnline, false);

  // 2. 管理员拉取会话带 active=1 后，访客看到在线
  const sess0 = await (await call(env, '/api/chat/sessions?active=1', { cookie })).json();
  assert.equal(sess0.ok, true);
  assert.equal(sess0.items.length, 0);
  const st1 = await (await lc.handle(makeVisitorReq('/api/chat/status'), env)).json();
  assert.equal(st1.adminOnline, true);

  // 3. 访客发第一条消息（自动建会话 + 下发 token）
  const send1 = await (await lc.handle(makeVisitorReq('/api/chat/send', {
    method: 'POST',
    body: { body: '小红书链接解析报错了', page: 'https://xiaohongshuqushuiyin.pages.dev/', deviceId: 'dev_001' },
  }), env)).json();
  assert.equal(send1.ok, true);
  assert.match(send1.sessionId, /^ch_/);
  assert.match(send1.token, /^[a-f0-9]{48}$/);
  assert.equal(send1.message.sender, 'user');
  const { sessionId, token } = send1;

  // 错 token 不能偷看对话
  const badAuth = await lc.handle(makeVisitorReq('/api/chat/messages?sessionId=' + sessionId, { token: '0'.repeat(48) }), env);
  assert.equal(badAuth.status, 403);

  // 4. 后台看到未读=1 的会话，打开并标记已读
  const sess1 = await (await call(env, '/api/chat/sessions?active=1', { cookie })).json();
  assert.equal(sess1.items.length, 1);
  assert.equal(sess1.items[0].id, sessionId);
  assert.equal(sess1.items[0].unreadAdmin, 1);
  assert.equal(sess1.summary.unread, 1);

  const msgsAdmin = await (await call(env, '/api/chat/messages?sessionId=' + sessionId + '&markRead=1', { cookie })).json();
  assert.equal(msgsAdmin.ok, true);
  assert.equal(msgsAdmin.messages.length, 1);
  assert.equal(msgsAdmin.session.unreadAdmin, 0);

  // 5. 后台带截图回复访客
  const fd = new FormData();
  fd.append('sessionId', sessionId);
  fd.append('body', '博士收到，发你张排查截图');
  fd.append('image', new File([new Uint8Array([137, 80, 78, 71])], 'check.png', { type: 'image/png' }));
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

  // 访客凭 token 能读取自己会话的图片，错误 token 被拒
  const fOk = await lc.handle(makeVisitorReq('/api/chat/file?key=' + encodeURIComponent(attKey) + '&sid=' + sessionId + '&token=' + token), env);
  assert.equal(fOk.status, 200);
  assert.equal(fOk.headers.get('content-type'), 'image/png');
  const fBad = await lc.handle(makeVisitorReq('/api/chat/file?key=' + encodeURIComponent(attKey) + '&sid=' + sessionId + '&token=' + 'f'.repeat(48)), env);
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
