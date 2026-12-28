import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

// Run the actual composer and api() with a fake DOM and manually settled requests.
const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const boot = readFileSync(new URL('../public/start.js', import.meta.url), 'utf8');
const request = boot.slice(boot.indexOf('  async function request('), boot.indexOf('  /* ---------- 主题'));
function composer() {
  const replies = [];
  let posted = Promise.withResolvers();
  const nodes = new Map();
  const element = () => ({
    value: '', textContent: '', parentElement: { removeAttribute() {} },
    addEventListener() {}, appendChild() {}, setAttribute() {}, removeAttribute() {},
    getAttribute() {}, querySelector() {}, querySelectorAll() { return []; },
    prepend() {}, replaceChildren() {}, focus() {}, classList: { add() {}, remove() {} },
  });
  function get(id) {
    if (!nodes.has(id)) nodes.set(id, element());
    return nodes.get(id);
  }
  // Pause just the next digest in this composer, then hash the actual bytes.
  const webCrypto = { randomUUID: () => crypto.randomUUID(), subtle: crypto.subtle };
  function pauseDigest() {
    const started = Promise.withResolvers();
    const gate = Promise.withResolvers();
    webCrypto.subtle = {
      async digest(algorithm, bytes) {
        webCrypto.subtle = crypto.subtle;
        started.resolve(algorithm);
        await gate.promise;
        return crypto.subtle.digest(algorithm, bytes);
      },
    };
    return { started: started.promise, resume: gate.resolve, fail: () => gate.reject(new Error('digest failed')) };
  }
  const context = {
    document: {
      getElementById: get, createElement: element, createElementNS: element,
      documentElement: element(), addEventListener() {}, removeEventListener() {},
    },
    window: element(), matchMedia: element, crypto: webCrypto, URLSearchParams, FormData, setTimeout() {}, clearTimeout() {},
    fetch(path, init) {
      if (path !== '/api/chat/reply') return Promise.resolve(Response.json({ ok: false }));
      const { promise, resolve, reject } = Promise.withResolvers();
      replies.push({
        key: init.headers['Idempotency-Key'],
        body: init.body instanceof FormData ? Object.fromEntries(init.body) : JSON.parse(init.body),
        finish(status = 200, message) {
          resolve(Response.json({ ok: status === 200, message, error: status === 200 ? undefined : '请求被拒绝' }, { status }));
        },
        respond: resolve,
        disconnect() { reject(new Error('offline')); },
      });
      posted.resolve(replies.at(-1));
      posted = Promise.withResolvers();
      return promise;
    },
  };
  // Exercise the shared request helper and real dashboard without the login page.
  runInNewContext(request + app.replace('export function', 'function').replace('  return enterDashboard;', `
    globalThis.ui = { state, showApp, logout, selectChatSession, sendChatReply, startChatPolling, loadChatSessions };
  `) + '\ninitDashboard(request, () => {});', context);
  const ui = context.ui;
  ui.showApp();
  function send(text, file = null) {
    get('chatInput').value = text;
    ui.state.chat.pickFile = file;
    return ui.sendChatReply();
  }
  return {
    ui, context,
    replies, input: get('chatInput'), button: get('chatSendBtn'), chat: ui.state.chat,
    open(id) { ui.selectChatSession({ id }); },
    send, pauseDigest, toast: get('toast'),
    // Wait for dispatch or an intentional early return, without timing assumptions.
    async upload(text, file) {
      const next = posted.promise;
      const done = send(text, file);
      const request = await Promise.race([next, done]);
      return request && { ...request, done };
    },
    async relogin() {
      const done = ui.logout();
      get('modalOk').onclick();
      await done;
      ui.showApp();
    },
  };
}

test('首屏列表和首条消息返回前，轮询不发重复请求也不丢弃原响应', async () => {
  const { ui, context, chat } = composer();
  const timers = new Map(), calls = [];
  const sessions = Promise.withResolvers(), messages = Promise.withResolvers();
  const session = { id: 'ch_first01', site: 'douyin' };
  context.setTimeout = (fn, ms) => { timers.set(ms, fn); return ms; };
  context.requestAnimationFrame = () => {};
  context.fetch = path => {
    calls.push(path);
    if (path.startsWith('/api/chat/sessions?')) return sessions.promise;
    if (path.startsWith('/api/chat/messages?')) return messages.promise;
    return Promise.resolve(Response.json({ ok: true }));
  };
  const first = ui.loadChatSessions(false);
  ui.startChatPolling();
  await timers.get(3000)();
  assert.equal(calls.filter(p => p.includes('/sessions?')).length, 1);
  sessions.resolve(Response.json({ ok: true, items: [session], summary: {} }));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(chat.activeId, session.id);
  await timers.get(2200)();
  assert.equal(calls.filter(p => p.includes('/messages?')).length, 1);
  messages.resolve(Response.json({ ok: true, messages: [{ id: 3, body: '首条消息' }] }));
  assert.equal(await first, true);
  assert.equal(chat.lastMsgId, 3);
  await timers.get(2200)();
  assert.match(calls.at(-1), /afterId=3/);
});

test('列表带回首个会话的消息时直接渲染，其他会话的预取结果不能串入', async () => {
  for (const matches of [true, false]) {
    const { ui, context, chat } = composer();
    let loads = 0;
    context.requestAnimationFrame = () => {};
    context.fetch = async path => {
      if (path.includes('/sessions?')) {
        assert.match(path, /first=1/);
        return Response.json({ ok: true, items: [{ id: 'ch_first01' }], summary: {},
          first: { sessionId: matches ? 'ch_first01' : 'ch_other01', messages: [{ id: 5 }], more: true } });
      }
      loads++;
      return Response.json({ ok: true, messages: [{ id: 9 }] });
    };
    assert.equal(await ui.loadChatSessions(false), true);
    assert.equal(loads, matches ? 0 : 1);
    assert.equal(chat.lastMsgId, matches ? 5 : 9);
    assert.equal(chat.older, matches);
  }
});

test('unknown A, successful B, retry A reuses the key until confirmed', async () => {
  const { open, send, replies } = composer();
  open('A');
  const a = send(' message ');
  replies[0].disconnect();
  await a;
  open('B');
  const b = send('message');
  replies[1].finish();
  await b;
  open('A');
  const retry = send('message');
  assert.ok(replies[0].key);
  assert.notEqual(replies[1].key, replies[0].key);
  assert.equal(replies[2].key, replies[0].key);
  assert.deepEqual(replies[2].body, { sessionId: 'A', body: 'message' });
  replies[2].finish();
  await retry;
  const next = send('message');
  assert.notEqual(replies[3].key, replies[0].key);
  replies[3].finish();
  await next;
});

test('returning to A cannot duplicate an in-flight reply or lose it on disconnect', async () => {
  const { open, send, replies } = composer();
  open('A');
  const a = send('first');
  open('B');
  const b = send('second');
  replies[1].finish();
  await b;
  open('A');
  const duplicate = send('first');
  assert.equal(replies.length, 2);
  await duplicate;
  replies[0].disconnect();
  await a;
  const retry = send('first');
  assert.equal(replies[2].key, replies[0].key);
  replies[2].finish();
  await retry;
});

test('out-of-order completion settles only its operation and preserves the active draft', async () => {
  const { open, send, replies, input, button, chat } = composer();
  open('A');
  const old = send('old');
  open('B');
  const b = send('other');
  open('A');
  const current = send('new');
  input.value = 'editing';
  replies[1].finish(500);
  await b;
  replies[0].finish(200, { id: 1, body: 'old' });
  await old;
  assert.equal(button.disabled, true);
  assert.equal(input.value, 'editing');
  assert.equal(chat.messages.length, 0);
  replies[2].finish(200, { id: 2, body: 'new' });
  await current;
  assert.equal(button.disabled, false);
  assert.equal(input.value, 'editing');
  assert.equal(chat.messages.length, 1);
  assert.equal(chat.messages[0].id, 2);
  const independent = send('old');
  assert.notEqual(replies[3].key, replies[0].key);
  replies[3].finish();
  await independent;
  open('B');
  const retry = send('other');
  assert.equal(replies[4].key, replies[1].key);
  replies[4].finish();
  await retry;
});

test('logout forgets unknown operations and isolates old responses from the next login', async () => {
  const { open, send, replies, input, button, relogin, chat } = composer();
  open('A');
  const unknown = send('same');
  replies[0].disconnect();
  await unknown;
  const old = send('late');
  await relogin();
  assert.equal(chat.pendingReplies.size, 0);
  assert.equal(input.value, '');
  open('A');
  const current = send('same');
  assert.notEqual(replies[2].key, replies[0].key);
  replies[1].finish(401);
  await old;
  assert.equal(button.disabled, true);
  assert.equal(input.value, 'same');
  replies[2].finish();
  await current;
  assert.equal(input.value, '');
});

test('same chat retains distinct unknown text and file operations, including after a rejected retry', async () => {
  const { open, send, upload, replies, chat } = composer();
  const file = new File(['abc'], 'a.png', { type: 'image/png' });
  const other = new File(['xyz'], 'a.png', { type: 'image/png' });
  open('A');
  const first = await upload('one', file);
  replies[0].disconnect();
  await first.done;
  const second = send('two');
  replies[1].finish(500);
  await second;
  const third = await upload('one', other);
  assert.notEqual(replies[2].key, replies[0].key);
  chat.pickFile = file;
  replies[2].finish();
  await third.done;
  assert.equal(chat.pickFile, file);
  const retry = await upload('one', file);
  assert.equal(replies[3].key, replies[0].key);
  replies[3].finish(403);
  await retry.done;
  const retryText = send('two');
  assert.equal(replies[4].key, replies[1].key);
  replies[4].finish();
  await retryText;
  const retryFile = await upload('one', file);
  assert.equal(replies[5].key, replies[0].key);
  replies[5].finish();
  await retryFile.done;
  assert.equal(chat.pendingReplies.size, 0);
});

test('at capacity keep both in-flight and unknown keys, allow retries and free settled slots', async () => {
  const { open, send, replies, chat, button } = composer();
  open('A');
  const a = send('in flight');
  open('B');
  for (let i = 1; i < 64; i++) {
    const pending = send(String(i));
    replies[i].disconnect();
    await pending;
  }
  assert.equal(chat.pendingReplies.size, 64);
  const blocked = send('overflow');
  assert.equal(replies.length, 64);
  await blocked;
  assert.equal(button.disabled, false);
  open('A');
  const duplicate = send('in flight');
  assert.equal(replies.length, 64);
  await duplicate;
  open('B');
  const retry = send('1');
  assert.equal(replies[64].key, replies[1].key);
  replies[64].finish();
  await retry;
  assert.equal(chat.pendingReplies.size, 63);
  const fresh = send('overflow');
  replies[65].finish(400);
  await fresh;
  assert.equal(chat.pendingReplies.size, 63);
  replies[0].finish();
  await a;
  assert.equal(chat.pendingReplies.size, 62);
});

function image(bytes = 'abc', lastModified = 1000) {
  return new File([bytes], 'a.png', { type: 'image/png', lastModified });
}

test('reselecting the same attachment after switching chats reuses only the unknown operation', async () => {
  const { open, upload, chat } = composer();
  open('A');
  const first = await upload(' photo ', image());
  assert.ok(first.key);
  first.disconnect();
  await first.done;
  open('B');
  assert.equal(chat.pickFile, null);
  const other = await upload('photo', image());
  assert.notEqual(other.key, first.key);
  other.finish();
  await other.done;
  open('A');
  const retry = await upload('photo', image('abc', 2000));
  assert.equal(retry.key, first.key);
  assert.equal(retry.body.sessionId, 'A');
  assert.equal(retry.body.body, 'photo');
  assert.equal(await retry.body.image.text(), 'abc');
  retry.finish();
  await retry.done;
  assert.equal(chat.pendingReplies.size, 0);
  const independent = await upload('photo', image());
  assert.notEqual(independent.key, first.key);
  independent.finish();
  await independent.done;
});

test('reselecting an in-flight attachment never posts twice, even with no caption', async () => {
  const { open, upload, replies, button, chat } = composer();
  open('A');
  const first = await upload('', image());
  open('B');
  open('A');
  const picked = image();
  assert.equal(await upload('', picked), undefined);
  assert.equal(replies.length, 1);
  assert.equal(button.disabled, false);
  assert.equal(chat.pickFile, picked);
  first.finish(500);
  await first.done;
  const retry = await upload('', image());
  assert.equal(retry.key, first.key);
  retry.finish();
  await retry.done;
});

test('different bytes with identical file metadata stay distinct when responses arrive out of order', async () => {
  const { open, upload, button, chat } = composer();
  open('A');
  const first = await upload('photo', image('abc'));
  open('B');
  open('A');
  const second = await upload('photo', image('abd'));
  assert.notEqual(second.key, first.key);
  first.disconnect();
  await first.done;
  assert.equal(button.disabled, true);
  assert.equal(await chat.pickFile.text(), 'abd');
  second.finish();
  await second.done;
  const retry = await upload('photo', image('abc'));
  assert.equal(retry.key, first.key);
  retry.finish();
  await retry.done;
});

// Pause the read before SHA-256, then resume with real file bytes or a read error.
function slowImage() {
  const file = image();
  const gate = Promise.withResolvers();
  file.arrayBuffer = async () => {
    await gate.promise;
    return Blob.prototype.arrayBuffer.call(file);
  };
  return { file, resume: gate.resolve, fail: () => gate.reject(new Error('read failed')) };
}

test('a reply confirmed during the retry digest cannot turn that click into a new operation', async () => {
  const { open, upload, replies, button, chat } = composer();
  open('A');
  const original = await upload('', image());
  open('B');
  open('A');
  const slow = slowImage();
  const retry = upload('', slow.file);
  assert.equal(button.disabled, true);
  original.finish();
  await original.done;
  assert.equal(button.disabled, true);
  assert.equal(chat.pendingReplies.size, 0);
  slow.resume();
  assert.equal(await retry, undefined);
  assert.equal(replies.length, 1);
  assert.equal(button.disabled, false);
  const independent = await upload('', image());
  assert.notEqual(independent.key, original.key);
  independent.finish();
  await independent.done;
});

test('attachment preparation blocks concurrent submits and preserves edits', async () => {
  const { open, upload, send, input, button, chat, replies } = composer();
  open('A');
  const slow = slowImage();
  const attempt = upload('first', slow.file);
  assert.equal(button.disabled, true);
  await send('first', slow.file);
  assert.equal(replies.length, 0);
  assert.equal(chat.pendingReplies.size, 0);
  input.value = 'editing';
  const replacement = image('new');
  chat.pickFile = replacement;
  slow.resume();
  const request = await attempt;
  assert.equal(request.body.body, 'first');
  assert.equal(await request.body.image.text(), 'abc');
  assert.equal(replies.length, 1);
  request.finish();
  await request.done;
  assert.equal(input.value, 'editing');
  assert.equal(chat.pickFile, replacement);
  assert.equal(button.disabled, false);
});

for (const change of ['switch away and back', 'logout and log back in']) {
  test('a stale attachment digest cannot post or unlock a newer send after ' + change, async () => {
    const { open, send, upload, relogin, replies, input, button, chat } = composer();
    open('A');
    const slow = slowImage();
    const stale = send('old', slow.file);
    if (change === 'switch away and back') open('B');
    else await relogin();
    open('A');
    const current = await upload('new', image());
    slow.resume();
    await stale;
    assert.equal(replies.length, 1);
    assert.equal(chat.pendingReplies.size, 1);
    assert.equal(button.disabled, true);
    assert.equal(input.value, 'new');
    current.finish();
    await current.done;
    assert.equal(chat.pendingReplies.size, 0);
  });
}

test('an unreadable file cannot bypass matching or discard the unknown key', async () => {
  const { open, upload, replies, button, chat } = composer();
  open('A');
  const first = await upload('photo', image());
  first.disconnect();
  await first.done;
  const slow = slowImage();
  const failed = upload('photo', slow.file);
  slow.fail();
  assert.equal(await failed, undefined);
  assert.equal(button.disabled, false);
  assert.equal(chat.pickFile, slow.file);
  assert.equal(replies.length, 1);
  assert.equal(chat.pendingReplies.size, 1);
  const retry = await upload('photo', image());
  assert.equal(retry.key, first.key);
  retry.finish();
  await retry.done;
});

test('64 unconfirmed attachments still allow an exact retry and free a slot on success', async () => {
  const { open, upload, replies, button, chat } = composer();
  open('A');
  for (let i = 0; i < 64; i++) {
    const request = await upload('', image(Uint8Array.of(i)));
    request.disconnect();
    await request.done;
  }
  assert.equal(new Set(replies.map(r => r.key)).size, 64);
  assert.equal(chat.pendingReplies.size, 64);
  assert.equal(await upload('', image(Uint8Array.of(64))), undefined);
  assert.equal(replies.length, 64);
  assert.equal(button.disabled, false);
  open('B');
  open('A');
  const retry = await upload('', image(Uint8Array.of(0)));
  assert.equal(retry.key, replies[0].key);
  retry.finish();
  await retry.done;
  assert.equal(chat.pendingReplies.size, 63);
  const next = await upload('', image(Uint8Array.of(64)));
  assert.equal(chat.pendingReplies.size, 64);
  next.finish();
  await next.done;
});

const unknown = /未确认.*重试/;
const failed = /发送失败：请求被拒绝/;
for (const [result, notice, reuse] of [
  ['in flight', /仍在发送中/, true],
  [200, /已提交/, false],
  ...['offline', 500, 'invalid JSON', 'JSON string', '500 with ok true', 409, 429, 'rejected retry']
    .map(r => [r, unknown, true]),
  ...[400, 403, 404, 413, 415].map(r => [r, failed, false]),
]) {
  test('attachment retry during SHA-256: ' + result, async () => {
    const { open, send, upload, pauseDigest, replies, button, input, chat, toast } = composer();
    open('A');
    const first = await upload('photo', image());
    let old = first;
    if (result === 'rejected retry') {
      first.disconnect();
      await first.done;
      old = await upload('photo', image());
      assert.equal(old.key, first.key);
    }
    open('B');
    open('A');
    const count = replies.length;
    const picked = image();
    const digest = pauseDigest();
    const click = upload(' photo ', picked);
    assert.equal(await digest.started, 'SHA-256');
    await send(' photo ', picked);
    assert.equal(button.disabled, true);
    assert.equal(replies.length, count);
    toast.textContent = '';
    if (result !== 'in flight') {
      if (result === 'offline') old.disconnect();
      else if (result === 'invalid JSON') old.respond(new Response('{'));
      else if (result === 'JSON string') old.respond(Response.json('error'));
      else if (result === '500 with ok true') old.respond(Response.json({ ok: true }, { status: 500 }));
      else if (result === 'rejected retry') old.finish(403);
      else old.finish(result);
      await old.done;
      assert.equal(toast.textContent, '');
      assert.equal(button.disabled, true);
    }

    digest.resume();
    assert.equal(await click, undefined);
    assert.equal(replies.length, count);
    assert.match(toast.textContent, notice);
    if (result !== 200) assert.doesNotMatch(toast.textContent, /已提交/);
    assert.equal(button.disabled, false);
    assert.equal(input.value, ' photo ');
    assert.equal(chat.pickFile, picked);
    assert.equal(chat.pendingReplies.size, reuse ? 1 : 0);

    if (result === 'in flight') {
      old.disconnect();
      await old.done;
    }
    const next = await upload('photo', image());
    assert.equal(replies.length, count + 1);
    if (reuse) assert.equal(next.key, first.key);
    else assert.notEqual(next.key, first.key);
    next.finish();
    await next.done;
    assert.equal(chat.pendingReplies.size, 0);
    assert.equal(input.value, '');
    assert.equal(chat.pickFile, null);
  });
}

test('a SHA-256 failure preserves the draft and the unconfirmed operation', async () => {
  const { open, upload, pauseDigest, replies, button, input, chat, toast } = composer();
  open('A');
  const first = await upload('photo', image());
  first.disconnect();
  await first.done;
  const digest = pauseDigest();
  const picked = image();
  const click = upload('photo', picked);
  await digest.started;
  digest.fail();
  assert.equal(await click, undefined);
  assert.match(toast.textContent, /无法校验附件/);
  assert.equal(replies.length, 1);
  assert.equal(button.disabled, false);
  assert.equal(input.value, 'photo');
  assert.equal(chat.pickFile, picked);
  const retry = await upload('photo', image());
  assert.equal(retry.key, first.key);
  retry.finish();
  await retry.done;
});

test('a late attachment response and retry digest cannot affect an identical send after login', async () => {
  const { open, upload, send, pauseDigest, relogin, replies, input, chat, button, toast } = composer();
  open('A');
  const old = await upload('photo', image());
  open('B');
  open('A');
  const digest = pauseDigest();
  const stale = send('photo', image());
  await digest.started;
  await relogin();
  assert.equal(chat.pendingReplies.size, 0);
  assert.equal(chat.pickFile, null);
  open('A');
  const picked = image();
  const current = await upload('photo', picked);
  assert.notEqual(current.key, old.key);
  toast.textContent = '';
  old.finish(200, { id: 1, body: 'photo' });
  await old.done;
  digest.resume();
  await stale;
  assert.equal(replies.length, 2);
  assert.equal(toast.textContent, '');
  assert.equal(button.disabled, true);
  assert.equal(input.value, 'photo');
  assert.equal(chat.pickFile, picked);
  assert.equal(chat.messages.length, 0);
  assert.equal(chat.pendingReplies.size, 1);
  current.disconnect();
  await current.done;
  const retry = await upload('photo', image());
  assert.equal(retry.key, current.key);
  retry.finish();
  await retry.done;
});

test('matching uses the submitted filename, normalized media type and caption', async () => {
  const { open, upload } = composer();
  open('A');
  const file = (name, type = 'image/png') => new File(['abc'], name, { type });
  const first = await upload('photo', file(''));
  assert.equal(first.body.image.name, 'reply.png');
  first.disconnect();
  await first.done;
  for (const [text, picked] of [
    ['photo', file('a.png')],
    ['photo', file('reply.png', 'image/jpeg')],
    ['different', file('reply.png')],
  ]) {
    const other = await upload(text, picked);
    assert.notEqual(other.key, first.key);
    other.finish();
    await other.done;
  }
  const retry = await upload(' photo ', file('reply.png', 'image/png; charset=binary'));
  assert.equal(retry.key, first.key);
  retry.finish();
  await retry.done;
});
