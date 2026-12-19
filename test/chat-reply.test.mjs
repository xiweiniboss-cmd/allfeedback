import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

// Run the actual composer and api() with a fake DOM and manually settled requests.
const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
function composer() {
  const replies = [];
  const nodes = new Map();
  const element = () => ({
    value: '', textContent: '', parentElement: { removeAttribute() {} },
    addEventListener() {}, appendChild() {}, setAttribute() {}, removeAttribute() {},
    getAttribute() {}, querySelector() {}, querySelectorAll() { return []; },
    prepend() {}, replaceChildren() {}, focus() {}, classList: { remove() {} },
  });
  function get(id) {
    if (!nodes.has(id)) nodes.set(id, element());
    return nodes.get(id);
  }
  const context = {
    document: {
      getElementById: get, createElement: element, createElementNS: element,
      documentElement: element(), addEventListener() {}, removeEventListener() {},
    },
    window: element(), matchMedia: element, crypto, URLSearchParams, FormData, setTimeout() {}, clearTimeout() {},
    fetch(path, init) {
      if (path !== '/api/chat/reply') return Promise.resolve(Response.json({ ok: false }));
      const { promise, resolve, reject } = Promise.withResolvers();
      replies.push({
        key: init.headers['Idempotency-Key'],
        body: init.body instanceof FormData ? Object.fromEntries(init.body) : JSON.parse(init.body),
        finish(status = 200, message) { resolve(Response.json({ ok: status === 200, message }, { status })); },
        disconnect() { reject(new Error('offline')); },
      });
      return promise;
    },
  };
  // Skip the initial login probe only. No test hooks in the deployed script.
  runInNewContext(app.slice(0, app.lastIndexOf("api('/api/me')")) + `
    globalThis.ui = { state, showApp, logout, setActiveChat, sendChatReply };
  })();`, context);
  const ui = context.ui;
  ui.showApp();
  return {
    replies, input: get('chatInput'), button: get('chatSendBtn'), chat: ui.state.chat,
    open(id) { ui.setActiveChat({ id }); },
    send(text, file = null) {
      get('chatInput').value = text;
      ui.state.chat.pickFile = file;
      return ui.sendChatReply();
    },
    async relogin() {
      const done = ui.logout();
      get('modalOk').onclick();
      await done;
      ui.showApp();
    },
  };
}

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
  const { open, send, replies, chat } = composer();
  const file = new File(['abc'], 'a.png', { type: 'image/png' });
  const other = new File(['xyz'], 'a.png', { type: 'image/png' });
  open('A');
  const first = send('one', file);
  replies[0].disconnect();
  await first;
  const second = send('two');
  replies[1].finish(500);
  await second;
  const third = send('one', other);
  assert.notEqual(replies[2].key, replies[0].key);
  chat.pickFile = file;
  replies[2].finish();
  await third;
  assert.equal(chat.pickFile, file);
  const retry = send('one', file);
  assert.equal(replies[3].key, replies[0].key);
  replies[3].finish(403);
  await retry;
  const retryText = send('two');
  assert.equal(replies[4].key, replies[1].key);
  replies[4].finish();
  await retryText;
  const retryFile = send('one', file);
  assert.equal(replies[5].key, replies[0].key);
  replies[5].finish();
  await retryFile;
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
