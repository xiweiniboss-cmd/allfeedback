import { handleApi } from '../lib/app.js';
import { fakeD1 } from './d1.mjs';

export const ADMIN_KEY = 'test-admin-key-not-real';
export const ORIGIN = 'https://allfeedback.pages.dev';

export function memKV(init = {}) {
  const m = new Map(Object.entries(init));
  const log = [];
  return {
    m, log,
    async get(k) { log.push(['get', k]); return m.has(k) ? m.get(k) : null; },
    async put(k, v, o) { log.push(['put', k, o]); m.set(k, String(v)); },
    async delete(k) { log.push(['delete', k]); m.delete(k); },
    async list({ prefix = '', cursor, limit = 1000 } = {}) {
      log.push(['list', prefix]);
      const all = [...m.keys()].filter((k) => k.startsWith(prefix)).sort();
      const start = cursor ? Number(cursor) : 0;
      const keys = all.slice(start, start + limit).map((name) => ({ name }));
      const done = start + limit >= all.length;
      return { keys, list_complete: done, cursor: done ? undefined : String(start + limit) };
    },
  };
}
export function memR2(init = {}) {
  const m = new Map(Object.entries(init)); // key -> {data: Uint8Array, type}
  const deleted = [];
  return {
    m, deleted,
    async head(k) {
      const o = m.get(k);
      if (!o) return null;
      return { key: k, size: o.data.length, httpMetadata: { contentType: o.type } };
    },
    async get(k, opts) {
      const o = m.get(k);
      if (!o) return null;
      // workerd can include a whole-object range on an ordinary R2.get().
      let data = o.data, range = { offset: 0, length: o.data.length };
      if (opts && opts.range) {
        range = opts.range;
        const start = range.suffix !== undefined ? o.data.length - range.suffix : range.offset;
        const len = range.suffix !== undefined ? range.suffix : (range.length ?? o.data.length - start);
        data = o.data.slice(start, start + len);
      }
      return { body: data, size: o.data.length, httpMetadata: { contentType: o.type }, range };
    },
    async put(k, val, opts) {
      if (opts?.onlyIf?.etagDoesNotMatch === '*' && m.has(k)) return null;
      if (val instanceof Blob) val = await val.arrayBuffer();
      let data;
      if (val instanceof Uint8Array) data = val;
      else if (val instanceof ArrayBuffer) data = new Uint8Array(val);
      else if (val && typeof val.getReader === 'function') {
        const reader = val.getReader();
        const chunks = [];
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
        }
        const total = chunks.reduce((a, c) => a + c.byteLength, 0);
        data = new Uint8Array(total);
        let off = 0;
        for (const c of chunks) { data.set(c, off); off += c.byteLength; }
      } else {
        data = new TextEncoder().encode(String(val || ''));
      }
      m.set(k, { data, type: (opts && opts.httpMetadata && opts.httpMetadata.contentType) || 'application/octet-stream' });
      return { key: k, size: data.byteLength };
    },
    async delete(k) { deleted.push(k); m.delete(k); },
  };
}

export function seed() {
  const now = Date.UTC(2026, 11, 6, 4, 0, 0);
  const kv = {
    // 共用 KV 里的非本站数据：绝不能被列出 / 读取 / 删除
    sess_abcdef: JSON.stringify({ user: 'alice', token: 'SECRET-SESSION' }),
    conv_123: JSON.stringify({ messages: ['private chat'] }),
    user_alice: JSON.stringify({ pw: 'hash' }),
    pricing2: '{}',
  };
  const r2 = {
    'chat/ch_demo_001/1.png': { data: new Uint8Array([1, 2, 3, 4]), type: 'image/png' },
    'chat/ch_demo_001/a.svg': { data: new TextEncoder().encode('<svg onload=alert(1)>'), type: 'image/svg+xml' },
    'chat/ch_demo_001/v.mp4': { data: new Uint8Array(100), type: 'video/mp4' },
    'chat/ch_demo_001/x.html': { data: new TextEncoder().encode('<script>alert(1)</script>'), type: 'text/html' },
  };
  return { now, kv, r2 };
}

export function makeEnv(opts = {}) {
  const s = seed();
  return { env: { FEEDBACK_ADMIN_KEY: ADMIN_KEY, TURNSTILE_DISABLED: '1', FEEDBACK_KV: memKV(s.kv), FEEDBACK_BUCKET: memR2(s.r2), ...opts }, seed: s };
}
export function makeChatEnv(opts = {}) {
  const db = opts.PARSE_DB !== undefined ? opts.PARSE_DB : fakeD1();
  const base = makeEnv({ PARSE_DB: db, ...opts });
  return { ...base, db };
}

export async function call(env, path, { method = 'GET', body, cookie, headers = {}, ip = '9.9.9.9' } = {}) {
  const h = new Headers({ 'cf-connecting-ip': ip, ...headers });
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  if (body !== undefined && !isForm && !h.has('content-type')) h.set('content-type', 'application/json');
  if (body !== undefined && !h.has('origin')) h.set('origin', ORIGIN);
  if (cookie) h.set('cookie', cookie);
  const reqBody = body === undefined ? undefined : isForm || typeof body === 'string' ? body : JSON.stringify(body);
  const req = new Request(ORIGIN + path, { method, headers: h, body: reqBody });
  return handleApi(req, env);
}

export async function login(env) {
  const r = await call(env, '/api/login', { method: 'POST', body: { key: ADMIN_KEY } });
  if (r.status !== 200) throw new Error('login failed ' + r.status);
  return r.headers.get('set-cookie').split(';')[0];
}
