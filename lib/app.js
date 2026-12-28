import { recordMedia, mediaSummary, setInvoice } from './media.js';
import { readChatFile, fileResponse } from '../shared/chat-range.js';
import { deliveryId, deliver } from '../shared/chat-delivery.js';
import { cleanupStatus, drainUploads } from './chat-cleanup.js';
// allfeedback 在线对话与运维后台：后端逻辑（Pages Functions 通过 functions/api/[[route]].js 调用）
//
// 安全边界（重要）：FEEDBACK_KV 和 DeepSeek 站共用，里面还有用户账号、会话、聊天记录等。
// 本站对 KV 的所有访问都经过 guardKV()，仅允许读写本站登录失败计数 admfail_allfeedback_…；
// 其他任何键一律抛错，永远不会被读出或返回给前端。
// R2 附件接口只允许 chat/ 前缀的对象。

import { pfClassify, PF_SKIP_RE } from '../shared/pf-recorder.js';

export const CHAT_SID_RE = /^ch_[a-z0-9_]{6,64}$/;
export const FILE_KEY_RE = /^chat\/[A-Za-z0-9._\/-]{1,200}$/;
export const SAFE_ATTACH_TYPE = /^(image\/(png|jpe?g|pjpeg|gif|webp|heic|heif|avif|bmp)|video\/[a-z0-9.+-]+)$/i;
export const ADMIN_COOKIE = 'af_admin';
export const ADMIN_SESSION_SECS = 12 * 3600;
export const ADMIN_FAIL_MAX = 10;
export const ADMIN_FAIL_GLOBAL_MAX = 60;
export const ADMIN_FAIL_WINDOW_SECS = 900;
export const LOGIN_BODY_MAX = 4096;
export const LOGIN_KEY_MAX = 256;
export const LOGIN_TS_ACTION = 'login';
export const JSON_BODY_MAX = 16 * 1024;
export const FAIL_PREFIX = 'admfail_allfeedback_';
export const CHAT_IMG_MAX = 20 * 1024 * 1024;
export const PET_FILE_NAMES = ['idle.webp', 'interact.webp', 'happy.webp'];
export const PET_FILE_MAX = 3 * 1024 * 1024;
export const CHAT_BODY_MAX = 2000;
export const PF_SITES = ['douyin', 'xiaohongshu', 'bilibili', 'youtube', 'tiktok', 'kuaishou', 'weibo'];
export const PF_DAYS = 30;
export const PF_REASONS = {
  timeout: '超时', upstream_http: '上游接口报错', upstream_quota: '上游额度 / 限流', no_media: '没找到视频（已删除 / 私密 / 链接失效）',
  network: '网络错误', bad_upstream: '上游返回格式异常', config: '站点配置缺失', exception: '程序异常', other: '其他',
};

export const SITES = {
  douyin: '抖音', xiaohongshu: '小红书', bilibili: 'B站', youtube: 'YouTube', tiktok: 'TikTok',
  kuaishou: '快手', weibo: '微博', ins: 'Instagram', x: 'X', deepseek: 'DeepSeek', zhijia: '智驾模拟器', brake: '刹车模拟器', aisitebijia: '可乐AI比价', other: '其他',
};

/* ---------------- KV 访问守卫（仅限登录失败计数） ---------------- */
export class KeyNotAllowed extends Error {}
export function guardKV(kv) {
  const failPrefix = FAIL_PREFIX;
  const isFail = (k) => typeof k === 'string' && k.startsWith(failPrefix);
  const deny = (op, k) => { throw new KeyNotAllowed('KV ' + op + ' not allowed: ' + String(k).slice(0, 40)); };
  return {
    async get(k) {
      if (!isFail(k)) deny('get', k);
      return kv.get(k);
    },
    async put(k, v, opts) {
      if (!isFail(k)) deny('put', k);
      return kv.put(k, v, opts);
    },
    async delete(k) {
      deny('delete', k);
    },
    async list(opts = {}) {
      deny('list', opts && opts.prefix);
    },
  };
}

/* ---------------- 通用 ---------------- */
export function json(data, status = 200, extra) {
  const h = new Headers({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  if (extra) for (const [k, v] of Object.entries(extra)) h.append(k, v);
  return new Response(JSON.stringify(data), { status, headers: h });
}
const str = (x, n) => (x == null ? '' : String(x)).slice(0, n);
const num = (x) => (Number.isFinite(Number(x)) && Number(x) > 0 ? Math.floor(Number(x)) : 0);
function dayCN(ms) { return new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 10); }
function cleanPreview(v) {
  return Array.from(String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, 120).join('');
}
function randHex(bytes) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  let out = '';
  for (const b of buf) out += b.toString(16).padStart(2, '0');
  return out;
}
export function ipLimitKey(ip) {
  ip = String(ip || '').trim().toLowerCase();
  if (!ip.includes(':')) return ip;
  let s = ip.split('%')[0];
  const v4 = s.match(/(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (v4 && /^::(ffff:)?[\d.]+$/.test(s)) return v4[1];
  if (v4) s = s.slice(0, -v4[1].length) + '0:0';
  const halves = s.split('::');
  const head = halves[0] ? halves[0].split(':') : [];
  let parts = head;
  if (halves.length > 1) {
    const tail = halves[1] ? halves[1].split(':') : [];
    parts = head.concat(Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), tail);
  }
  parts = parts.slice(0, 4).map((x) => (parseInt(x || '0', 16) || 0).toString(16));
  while (parts.length < 4) parts.push('0');
  return parts.join(':') + '::/64';
}

/* ---------------- 管理员登录 ---------------- */
async function timingSafeSecretEqual(a, b) {
  const enc = new TextEncoder();
  const nonce = new Uint8Array(32);
  crypto.getRandomValues(nonce);
  const k = await crypto.subtle.importKey('raw', nonce, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const [da, db] = await Promise.all([
    crypto.subtle.sign('HMAC', k, enc.encode(String(a))),
    crypto.subtle.sign('HMAC', k, enc.encode(String(b))),
  ]);
  const ua = new Uint8Array(da), ub = new Uint8Array(db);
  let x = 0;
  for (let i = 0; i < ua.length; i++) x |= ua[i] ^ ub[i];
  return x === 0;
}
async function sha256Hex(msg) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(msg)));
  let out = '';
  for (const b of new Uint8Array(d)) out += b.toString(16).padStart(2, '0');
  return out;
}
async function hmac(secret, msg) {
  const enc = new TextEncoder();
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(msg)));
  let s = '';
  for (const b of sig) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const adminSig = (secret, exp) => hmac(secret, 'allfeedback|' + exp);
function cookieValue(request) {
  for (const part of (request.headers.get('Cookie') || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === ADMIN_COOKIE) return part.slice(i + 1).trim();
  }
  return '';
}
async function isCookieRevoked(db, rawCookie) {
  if (!db || typeof db.prepare !== 'function' || !rawCookie) return false;
  try {
    const rev = await db.prepare('SELECT exp FROM rate_counter WHERE k = ?').bind('af_rev:' + (await sha256Hex(rawCookie))).first();
    return !!(rev && Number(rev.exp) > Date.now());
  } catch (e) {
    if (/no such table/i.test(String((e && e.message) || e))) return false;
    return true;
  }
}
export async function isAdmin(request, env) {
  const secret = String((env && env.FEEDBACK_ADMIN_KEY) || '');
  if (!secret) return false;
  const raw = cookieValue(request);
  const m = raw.match(/^(\d{9,11})\.([A-Za-z0-9_-]{20,})$/);
  if (!m || Number(m[1]) < Math.floor(Date.now() / 1000)) return false;
  const sigOk = await timingSafeSecretEqual(m[2], await adminSig(secret, m[1]));
  if (!sigOk) return false;
  if (await isCookieRevoked(env && env.PARSE_DB, raw)) return false;
  return true;
}
export async function makeCookie(env, expOverride) {
  const exp = Number.isInteger(expOverride) ? expOverride : (Math.floor(Date.now() / 1000) + ADMIN_SESSION_SECS);
  return ADMIN_COOKIE + '=' + exp + '.' + (await adminSig(String(env.FEEDBACK_ADMIN_KEY), exp)) +
    '; Path=/; Max-Age=' + ADMIN_SESSION_SECS + '; HttpOnly; Secure; SameSite=Strict';
}
async function makeFreshCookie(env) {
  const secret = String(env.FEEDBACK_ADMIN_KEY);
  const db = env && env.PARSE_DB;
  let exp = Math.floor(Date.now() / 1000) + ADMIN_SESSION_SECS;
  if (db && typeof db.prepare === 'function') {
    for (let i = 0; i < 5; i++) {
      const val = exp + '.' + (await adminSig(secret, exp));
      if (!(await isCookieRevoked(db, val))) break;
      exp++;
    }
  }
  return makeCookie(env, exp);
}
const clearCookie = () => ADMIN_COOKIE + '=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict';
export function sameOrigin(request) {
  const sfs = request.headers.get('Sec-Fetch-Site');
  if (sfs && sfs !== 'same-origin') return false;
  const o = request.headers.get('Origin');
  if (o && o !== new URL(request.url).origin) return false;
  if (!o && sfs !== 'same-origin') return false;
  return true;
}
const isJson = (request) => (request.headers.get('content-type') || '').toLowerCase().includes('application/json');
async function readJsonLimited(request, maxBytes) {
  const declared = Number(request.headers.get('content-length') || 0);
  if (Number.isFinite(declared) && declared > maxBytes) return { ok: false, status: 413, error: '请求内容过大' };
  let raw;
  try {
    if (request.body && typeof request.body.getReader === 'function') {
      const reader = request.body.getReader();
      const chunks = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          try { await reader.cancel(); } catch {}
          return { ok: false, status: 413, error: '请求内容过大' };
        }
        chunks.push(value);
      }
      const buf = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) { buf.set(c, off); off += c.byteLength; }
      raw = new TextDecoder().decode(buf);
    } else {
      raw = await request.text();
      if (new TextEncoder().encode(raw).byteLength > maxBytes) return { ok: false, status: 413, error: '请求内容过大' };
    }
  } catch {
    return { ok: false, status: 400, error: '请求格式错误' };
  }
  let parsed;
  try { parsed = JSON.parse(raw); } catch { return { ok: false, status: 400, error: '请求格式错误' }; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, status: 400, error: '请求格式错误' };
  }
  return { ok: true, data: parsed };
}
async function readBody(request) {
  const r = await readJsonLimited(request, JSON_BODY_MAX);
  return r.ok ? r.data : null;
}

async function reserveD1LoginSlot(db, key, limit, nowMs, windowMs) {
  const got = await db.prepare(
    'INSERT INTO rate_counter (k, n, last, exp) VALUES (?, 1, ?, ?) ' +
    'ON CONFLICT(k) DO UPDATE SET ' +
    '  n = CASE WHEN rate_counter.exp <= ? THEN 1 ELSE rate_counter.n + 1 END, ' +
    '  last = excluded.last, ' +
    '  exp = CASE WHEN rate_counter.exp <= ? THEN excluded.exp ELSE rate_counter.exp END ' +
    'WHERE rate_counter.exp <= ? OR rate_counter.n < ? ' +
    'RETURNING n, exp'
  ).bind(key, nowMs, nowMs + windowMs, nowMs, nowMs, nowMs, limit).first();
  if (got) return { ok: true, exp: Number(got.exp) || (nowMs + windowMs) };
  const cur = await db.prepare('SELECT exp FROM rate_counter WHERE k = ?').bind(key).first();
  const retryAfter = Math.max(1, Math.ceil(((Number(cur && cur.exp) || (nowMs + windowMs)) - nowMs) / 1000));
  return { ok: false, retryAfter };
}

const flagOn = (v) => /^(1|true|yes|on)$/i.test(String(v == null ? '' : v).trim());
export function turnstileKeys(env) {
  if (env && flagOn(env.TURNSTILE_DISABLED)) return null;
  const site = String((env && env.TURNSTILE_SITE_KEY) || '').trim();
  const secret = String((env && env.TURNSTILE_SECRET_KEY) || '').trim();
  return site && secret ? { site, secret } : null;
}
function publicTurnstile(env) {
  return { siteKey: turnstileKeys(env)?.site || '', required: !flagOn(env?.TURNSTILE_DISABLED) };
}
async function verifyLoginTurnstile(token, env, request) {
  if (env && flagOn(env.TURNSTILE_DISABLED)) return { ok: true };
  const ks = turnstileKeys(env);
  if (!ks) return { ok: false, status: 503, code: 'HUMAN_UNAVAILABLE', error: '人机验证未就绪，请稍后再试' };
  if (typeof token !== 'string' || !token.trim() || token.trim().length > 2048) {
    return { ok: false, status: 400, code: 'HUMAN_REQUIRED', error: '请先完成人机验证后再登录' };
  }
  const clean = token.trim();
  try {
    const body = new URLSearchParams();
    body.set('secret', ks.secret);
    body.set('response', clean);
    const ip = request.headers.get('cf-connecting-ip') || '';
    if (ip) body.set('remoteip', ip);
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) return { ok: false, status: 503, code: 'HUMAN_UNAVAILABLE', error: '人机验证服务繁忙，请稍后重试' };
    const j = await r.json().catch(() => null);
    if (!j || j.success !== true) {
      return { ok: false, status: 403, code: 'HUMAN_FAILED', error: '人机验证未通过，请重新验证' };
    }
    const reqHost = new URL(request.url).hostname.toLowerCase();
    const gotHost = String(j.hostname || '').toLowerCase();
    if (!gotHost || gotHost !== reqHost) {
      return { ok: false, status: 403, code: 'HUMAN_FAILED', error: '人机验证域名不匹配，请刷新重试' };
    }
    if (String(j.action || '') !== LOGIN_TS_ACTION) {
      return { ok: false, status: 403, code: 'HUMAN_FAILED', error: '人机验证场景不匹配，请重新验证' };
    }
    return { ok: true };
  } catch {
    return { ok: false, status: 503, code: 'HUMAN_UNAVAILABLE', error: '人机验证服务繁忙，请稍后重试' };
  }
}

async function handleLogin(request, env, kv) {
  if (request.method !== 'POST') return json({ ok: false, error: '方法不支持' }, 405);
  if (!isJson(request)) return json({ ok: false, error: '请求格式错误' }, 415);
  if (!sameOrigin(request)) return json({ ok: false, error: '禁止跨站登录' }, 403);
  const secret = String(env.FEEDBACK_ADMIN_KEY || '');
  if (!secret) return json({ ok: false, error: '未配置管理密码' }, 500);

  const parsed = await readJsonLimited(request, LOGIN_BODY_MAX);
  if (!parsed.ok) return json({ ok: false, error: parsed.error }, parsed.status);
  const key = parsed.data.key;
  if (typeof key !== 'string' || !key) return json({ ok: false, error: '请输入管理密码' }, 400);
  if (key.length > LOGIN_KEY_MAX) return json({ ok: false, error: '密码长度超出限制' }, 400);

  const ipk = normBlockValue('ip', request.headers.get('cf-connecting-ip') || '');
  if (!ipk) return json({ ok: false, error: '无法识别客户端，请稍后重试' }, 503);

  // 先过 Turnstile 人机验证，防止未过验证的脚本刷爆全局失败计数造成管理员被锁
  const rawTs = request.headers.get('X-Turnstile-Token') ||
    (typeof parsed.data.turnstile === 'string' ? parsed.data.turnstile : '') ||
    (typeof parsed.data['cf-turnstile-response'] === 'string' ? parsed.data['cf-turnstile-response'] : '');
  const tsCheck = await verifyLoginTurnstile(rawTs, env, request);
  if (!tsCheck.ok) return json({ ok: false, code: tsCheck.code, error: tsCheck.error }, tsCheck.status);

  const db = env && env.PARSE_DB;
  let usedD1 = false;
  const ipKey = 'af_fail:ip:' + ipk;
  const globalKey = 'af_fail:global';
  if (db && typeof db.prepare === 'function') {
    const nowMs = Date.now();
    const winMs = ADMIN_FAIL_WINDOW_SECS * 1000;
    try {
      // 先原子占用尝试槽，防并发爆破绕过；验密成功后立即清零单 IP 计数并归还全局槽位
      const ipSlot = await reserveD1LoginSlot(db, ipKey, ADMIN_FAIL_MAX, nowMs, winMs);
      if (!ipSlot.ok) {
        return json({ ok: false, error: '密码错误次数过多，请 15 分钟后再试' }, 429, { 'Retry-After': String(ipSlot.retryAfter) });
      }
      const gSlot = await reserveD1LoginSlot(db, globalKey, ADMIN_FAIL_GLOBAL_MAX, nowMs, winMs);
      if (!gSlot.ok) {
        try { await db.prepare('UPDATE rate_counter SET n = MAX(0, n - 1) WHERE k = ?').bind(ipKey).run(); } catch {}
        return json({ ok: false, error: '当前登录尝试过于频繁，请稍后再试' }, 429, { 'Retry-After': String(gSlot.retryAfter) });
      }
      usedD1 = true;
    } catch (e) {
      if (!(/no such table/i.test(String((e && e.message) || e)) && kv)) {
        return json({ ok: false, error: '登录保护服务繁忙，请稍后重试' }, 503);
      }
    }
  }

  let kvFk = '';
  let kvFails = 0;
  if (!usedD1) {
    if (!kv) return json({ ok: false, error: '登录保护服务暂不可用，请稍后重试' }, 503);
    kvFk = FAIL_PREFIX + ipk;
    try {
      kvFails = Number((await kv.get(kvFk)) || 0);
    } catch {
      return json({ ok: false, error: '登录保护服务繁忙，请稍后重试' }, 503);
    }
    if (kvFails >= ADMIN_FAIL_MAX) {
      return json({ ok: false, error: '密码错误次数过多，请 15 分钟后再试' }, 429, { 'Retry-After': String(ADMIN_FAIL_WINDOW_SECS) });
    }
  }

  const matched = await timingSafeSecretEqual(key, secret);
  if (!matched) {
    if (!usedD1) {
      try { await kv.put(kvFk, String(kvFails + 1), { expirationTtl: ADMIN_FAIL_WINDOW_SECS }); }
      catch { return json({ ok: false, error: '登录保护服务繁忙，请稍后重试' }, 503); }
    }
    return json({ ok: false, error: '密码错误' }, 403);
  }

  if (usedD1) {
    try {
      await db.prepare('DELETE FROM rate_counter WHERE k = ?').bind(ipKey).run();
      await db.prepare('UPDATE rate_counter SET n = MAX(0, n - 1) WHERE k = ?').bind(globalKey).run();
    } catch {}
  }
  return json({ ok: true }, 200, { 'Set-Cookie': await makeFreshCookie(env) });
}
async function handleLogout(request, env) {
  if (request.method !== 'POST') return json({ ok: false, error: '方法不支持' }, 405);
  if (!sameOrigin(request)) return json({ ok: false, error: '禁止跨站请求' }, 403);
  const db = env && env.PARSE_DB;
  if (db && typeof db.prepare === 'function' && (await isAdmin(request, env))) {
    try { await db.prepare("UPDATE chat_presence SET last_seen = -last_seen WHERE k = 'admin' AND last_seen > 0").run(); } catch {}
    const raw = cookieValue(request);
    const m = raw.match(/^(\d{9,11})\.[A-Za-z0-9_-]{20,}$/);
    if (m) {
      const expMs = Math.max(Date.now() + 60000, Number(m[1]) * 1000);
      try {
        await db.prepare(
          'INSERT INTO rate_counter (k, n, last, exp) VALUES (?, 1, ?, ?) ON CONFLICT(k) DO UPDATE SET last = excluded.last, exp = excluded.exp'
        ).bind('af_rev:' + (await sha256Hex(raw)), Date.now(), expMs).run();
      } catch {}
    }
  }
  return json({ ok: true }, 200, { 'Set-Cookie': clearCookie() });
}

/* ---------------- 在线对话（D1 parse_log + R2 chat/） ---------------- */
async function touchAdminPresence(db, ts = Date.now()) {
  try {
    await db.prepare("INSERT INTO chat_presence (k, last_seen) VALUES ('admin', ?) ON CONFLICT(k) DO UPDATE SET last_seen = excluded.last_seen WHERE excluded.last_seen >= chat_presence.last_seen + 10000").bind(ts).run();
  } catch {}
}

function shapeSession(x) {
  const site = String(x.site || 'other');
  return {
    id: String(x.id || ''),
    site,
    siteLabel: SITES[site] || site,
    page: /^https?:\/\//i.test(String(x.page || '')) ? str(x.page, 300) : '',
    ip: str(x.ip, 64),
    ipBlockValue: normBlockValue('ip', x.ip || ''),
    country: str(x.country, 8),
    region: str(x.region, 60),
    city: str(x.city, 60),
    deviceId: str(x.device_id, 64),
    ua: str(x.ua, 200),
    status: x.status === 'closed' ? 'closed' : 'open',
    unreadAdmin: num(x.unread_admin),
    unreadUser: num(x.unread_user),
    lastMsg: str(x.last_msg, 120),
    lastSender: x.last_sender === 'admin' ? 'admin' : x.last_sender === 'user' ? 'user' : '',
    lastMsgAt: num(x.last_msg_at),
    createdAt: num(x.created_at),
    updatedAt: num(x.updated_at),
  };
}

function shapeMessage(m) {
  return {
    id: num(m.id),
    sessionId: String(m.session_id || ''),
    sender: m.sender === 'admin' ? 'admin' : 'user',
    body: str(m.body, CHAT_BODY_MAX),
    attKey: FILE_KEY_RE.test(String(m.att_key || '')) && !String(m.att_key).includes('..') ? String(m.att_key) : '',
    attType: str(m.att_type, 80),
    attName: str(m.att_name, 120),
    attSize: num(m.att_size),
    createdAt: num(m.created_at),
  };
}

const SESSION_ORDER = ' ORDER BY CASE WHEN unread_admin > 0 THEN 0 ELSE 1 END, updated_at DESC, id DESC';
const MESSAGE_SELECT = 'SELECT id, session_id, sender, body, att_key, att_type, att_name, att_size, created_at FROM chat_messages WHERE session_id = ';
function messagePage(rows, backwards) {
  const messages = rows.results.slice(0, 200).map(shapeMessage);
  if (backwards) messages.reverse();
  return { messages, more: rows.results.length > 200 };
}

async function handleChatSessions(request, db) {
  const sp = new URL(request.url).searchParams;
  const presence = sp.get('active') === '1' ? touchAdminPresence(db) : null;
  // Other views need only the badge. Never drain R2 on a list read.
  if (sp.get('summary') === '1') {
    const [row] = await Promise.all([db.prepare('SELECT SUM(unread_admin) AS unread FROM chat_sessions').first(), presence]);
    return json({ ok: true, summary: { unread: num(row?.unread) } });
  }
  const offset = Math.min(Number.MAX_SAFE_INTEGER, num(sp.get('offset')));

  const site = Object.prototype.hasOwnProperty.call(SITES, sp.get('site') || '') ? sp.get('site') : '';
  const status = sp.get('status') === 'open' || sp.get('status') === 'closed' ? sp.get('status') : '';
  const q = str(sp.get('q'), 80).trim().toLowerCase();
  const limit = Math.min(100, Math.max(1, parseInt(sp.get('limit') || '60', 10) || 60));

  const totals = db.prepare(
    'SELECT site, status, COUNT(*) AS n, SUM(unread_admin) AS unread FROM chat_sessions GROUP BY site, status'
  );
  const where = [], args = [];
  if (site) { where.push('site = ?'); args.push(site); }
  if (status) { where.push('status = ?'); args.push(status); }
  if (q) {
    const like = '%' + q.replace(/[%_\\]/g, '\\$&') + '%';
    where.push("(LOWER(last_msg) LIKE ? ESCAPE '\\' OR LOWER(ip) LIKE ? ESCAPE '\\' OR LOWER(city) LIKE ? ESCAPE '\\' OR LOWER(region) LIKE ? ESCAPE '\\' OR LOWER(id) LIKE ? ESCAPE '\\' OR LOWER(device_id) LIKE ? ESCAPE '\\')");
    args.push(like, like, like, like, like, like);
  }
  const sql = 'SELECT id, site, page, ip, country, region, city, device_id, ua, status, unread_admin, unread_user, last_msg, last_sender, last_msg_at, created_at, updated_at ' +
    'FROM chat_sessions' + (where.length ? ' WHERE ' + where.join(' AND ') : '') +
    SESSION_ORDER + ' LIMIT ? OFFSET ?';
  const queries = [totals, db.prepare(sql).bind(...args, limit + 1, offset)];
  // 首屏在同一批次、按相同顺序选中首个会话。读取消息不会确认已读。
  if (sp.get('first') === '1' && !offset && !where.length) {
    queries.push(db.prepare(MESSAGE_SELECT + '(SELECT id FROM chat_sessions' + SESSION_ORDER + ' LIMIT 1) ORDER BY id DESC LIMIT 201'));
  }
  const [[sumRows, rows, first]] = await Promise.all([db.batch(queries), presence]);
  const items = rows.results.slice(0, limit).map(shapeSession);
  let total = 0, open = 0, unread = 0;
  const bySite = new Map();
  for (const r of (sumRows && sumRows.results) || []) {
    const s = String(r.site || 'other');
    const n = num(r.n);
    const u = num(r.unread);
    total += n;
    if (r.status !== 'closed') open += n;
    unread += u;
    const cur = bySite.get(s) || { site: s, label: SITES[s] || s, total: 0, open: 0, unread: 0 };
    cur.total += n;
    if (r.status !== 'closed') cur.open += n;
    cur.unread += u;
    bySite.set(s, cur);
  }

  return json({
    ok: true,
    items, more: rows.results.length > limit, offset,
    first: first && items.length ? { sessionId: items[0].id, ...messagePage(first, true) } : undefined,
    summary: {
      total, open, unread,
      sites: [...bySite.values()].sort((a, b) => b.unread - a.unread || b.total - a.total),
    },
    siteNames: SITES,
  });
}

async function handleChatMessages(request, env, db) {
  const sp = new URL(request.url).searchParams;
  const sid = sp.get('sessionId') || '';
  if (!CHAT_SID_RE.test(sid)) return json({ ok: false, error: '会话 ID 格式错误' }, 400);
  const session = db.prepare(
    'SELECT id, site, page, ip, country, region, city, device_id, ua, status, unread_admin, unread_user, last_msg, last_sender, last_msg_at, created_at, updated_at FROM chat_sessions WHERE id = ?'
  ).bind(sid);

  const after = num(sp.get('afterId'));
  const before = num(sp.get('beforeId'));
  const latest = sp.get('latest') === '1' && !after && !before;
  const backwards = latest || before > 0;
  const boundary = before ? ' AND id < ?' : latest ? '' : ' AND id > ?';
  const page = db.prepare(MESSAGE_SELECT + '?' + boundary + ' ORDER BY id ' + (backwards ? 'DESC' : 'ASC') + ' LIMIT 201')
    .bind(sid, ...(latest ? [] : [before || after]));
  const [info, rows] = await db.batch([session, page]);
  const sRow = info.results[0];
  if (!sRow) return json({ ok: false, error: '对话不存在或已被删除' }, 404);
  return json({ ok: true, session: shapeSession(sRow), ...messagePage(rows, backwards) });
}

// A receipt, polling a hidden tab, and sending a reply are not read confirmations.
async function handleChatRead(request, db) {
  if (!sameOrigin(request)) return json({ ok: false }, 403);
  if (!isJson(request)) return json({ ok: false }, 415);
  const body = await readBody(request);
  const sid = body?.sessionId, through = body?.throughId;
  if (!CHAT_SID_RE.test(sid) || !Number.isSafeInteger(through) || through < 1) return json({ ok: false }, 400);
  const updated = await db.prepare(`UPDATE chat_sessions SET unread_admin=MIN(unread_admin,
    (SELECT count(*) FROM chat_messages WHERE session_id=? AND sender='user' AND id>?))
    WHERE id=? AND unread_admin>0 AND EXISTS(SELECT 1 FROM chat_messages WHERE session_id=? AND id=?)
    RETURNING unread_admin`).bind(sid, through, sid, sid, through).first();
  return json({ ok: true, unreadAdmin: updated?.unread_admin ?? null });
}

export function matchAttachMagic(type, bytes) {
  if (!bytes || bytes.length < 4) return false;
  const t = String(type || '').toLowerCase().split(';')[0].trim();
  const hasFtyp = () => bytes.length >= 8 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70;
  if (t === 'image/png') return bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47 && bytes[4] === 0x0D && bytes[5] === 0x0A && bytes[6] === 0x1A && bytes[7] === 0x0A;
  if (t === 'image/jpeg' || t === 'image/jpg' || t === 'image/pjpeg') return bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF;
  if (t === 'image/gif') return bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38;
  if (t === 'image/webp') return bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
  if (t === 'image/bmp') return bytes[0] === 0x42 && bytes[1] === 0x4D;
  if (t === 'image/heic' || t === 'image/heif' || t === 'image/avif') return hasFtyp();
  if (t === 'video/mp4' || t === 'video/quicktime' || t === 'video/x-m4v' || t === 'video/3gpp' || t === 'video/3gpp2') return hasFtyp();
  if (t === 'video/webm' || t === 'video/x-matroska') return bytes[0] === 0x1A && bytes[1] === 0x45 && bytes[2] === 0xDF && bytes[3] === 0xA3;
  if (t === 'video/ogg') return bytes[0] === 0x4F && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53;
  return false;
}

function cleanAttachName(name, fallback) {
  let s = String(name == null ? '' : name).split(/[\/\\]/).pop() || '';
  s = s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff"<>|:*?]/g, '').replace(/\s+/g, ' ').trim();
  return (s || fallback || 'reply').slice(0, 120);
}

async function handleChatReply(request, env, db) {
  if (!sameOrigin(request)) return json({ ok: false, error: '禁止跨站请求' }, 403);
  const ct = (request.headers.get('content-type') || '').toLowerCase();
  const isMultipart = ct.includes('multipart/form-data');
  const declaredLen = Number(request.headers.get('content-length') || 0);
  if (Number.isFinite(declaredLen) && declaredLen > (isMultipart ? CHAT_IMG_MAX + 512 * 1024 : 16 * 1024)) {
    return json({ ok: false, error: '请求内容过大' }, 413);
  }
  let sid, body, file = null;
  if (isMultipart) {
    let form;
    try { form = await request.formData(); } catch { return json({ ok: false, error: '请求格式错误' }, 400); }
    sid = str(form.get('sessionId'), 80).trim();
    body = str(form.get('body'), CHAT_BODY_MAX + 1).trim();
    const f = form.get('image');
    if (f && typeof f !== 'string' && f.size > 0) file = f;
  } else if (isJson(request)) {
    const b = await readBody(request);
    if (!b) return json({ ok: false, error: '请求格式错误' }, 400);
    sid = str(b.sessionId, 80).trim();
    body = str(b.body, CHAT_BODY_MAX + 1).trim();
  } else {
    return json({ ok: false, error: '请求格式错误' }, 415);
  }

  if (!CHAT_SID_RE.test(sid)) return json({ ok: false, error: '会话 ID 格式错误' }, 400);
  if (!body && !file) return json({ ok: false, error: '请输入回复内容或选择图片/视频' }, 400);
  if (body.length > CHAT_BODY_MAX) return json({ ok: false, error: '消息太长，请精简到 2000 字以内' }, 400);

  const sRow = await db.prepare('SELECT id,site FROM chat_sessions WHERE id = ?').bind(sid).first();
  if (!sRow) return json({ ok: false, error: '对话不存在或已被删除' }, 404);

  const now = Date.now();
  let attKey = '', attType = '', attName = '', attSize = 0;
  if (file) {
    attType = String(file.type || '').toLowerCase().split(';')[0].trim();
    if (!Object.prototype.hasOwnProperty.call(TYPE_EXT, attType)) return json({ ok: false, error: '只支持发送常见格式的图片和视频' }, 400);
    if (file.size > CHAT_IMG_MAX) return json({ ok: false, error: '单个附件不能超过 20MB' }, 400);
    if (!env.FEEDBACK_BUCKET) return json({ ok: false, error: '未绑定 R2 存储桶' }, 500);
    let headBytes = null;
    try { headBytes = new Uint8Array(await file.slice(0, 16).arrayBuffer()); } catch {}
    if (!matchAttachMagic(attType, headBytes)) return json({ ok: false, error: '文件内容与所选格式不符' }, 400);
    const ext = extForType(attType);
    attKey = 'chat/' + sid + '/' + now + '_' + randHex(4) + '.' + ext;
    attName = cleanAttachName(file.name, 'reply.' + ext);
    attSize = num(file.size);
  }

  let message;
  try {
    const id = await deliveryId(request, sRow.site, 'admin', sid, body, file, attType);
    const preview = cleanPreview(body || (attType.startsWith('video/') ? '[视频]' : '[图片]'));
    message = await deliver(db, env.FEEDBACK_BUCKET, {
      id, sid, site: sRow.site, sender: 'admin', body, preview,
      attKey, attType, attName, attSize, time: now, file,
    });
  } catch {
    return json({ ok: false, error: '发送未确认，请检查对话后重试' }, 500);
  }
  try { await touchAdminPresence(db, now); } catch {}
  return json({ ok: true, message: { ...message, sessionId: sid } });
}

async function handleChatStatus(request, env, db) {
  if (!isJson(request)) return json({ ok: false, error: '请求格式错误' }, 415);
  if (!sameOrigin(request)) return json({ ok: false, error: '禁止跨站请求' }, 403);
  const b = await readBody(request);
  if (!b) return json({ ok: false, error: '请求格式错误' }, 400);
  const sid = str(b.sessionId, 80).trim();
  const status = b.status === 'closed' ? 'closed' : b.status === 'open' ? 'open' : '';
  if (!CHAT_SID_RE.test(sid) || !status) return json({ ok: false, error: '参数错误' }, 400);
  const updated = await db.prepare(`UPDATE chat_sessions SET status=?,
    unread_admin=CASE WHEN ?='closed' THEN 0 ELSE unread_admin END,
    updated_at=? WHERE id=? RETURNING id`).bind(status, status, Date.now(), sid).first();
  if (!updated) return json({ ok: false, error: '对话不存在' }, 404);
  return json({ ok: true, sessionId: sid, status });
}

async function handleChatDelete(request, env, db) {
  if (!isJson(request)) return json({ ok: false, error: '请求格式错误' }, 415);
  if (!sameOrigin(request)) return json({ ok: false, error: '禁止跨站请求' }, 403);
  const b = await readBody(request);
  if (!b) return json({ ok: false, error: '请求格式错误' }, 400);
  const sid = str(b.sessionId, 80).trim();
  if (!CHAT_SID_RE.test(sid)) return json({ ok: false, error: '参数错误' }, 400);
  // Fail closed if the deletion trigger has not been installed yet.
  const removed = await db.prepare(`DELETE FROM chat_sessions WHERE id=?
    AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='chat_remove_session')
    RETURNING id`).bind(sid).first();
  if (!removed) return json({ ok: false, error: '对话不存在或未能删除' }, 404);
  let stats;
  try { stats = await drainUploads(db, env.FEEDBACK_BUCKET, sid); }
  catch { stats = { files: 0, fileErrors: 1 }; }
  return json({ ok: true, sessionId: sid, ...stats });
}

/* ---------------- 桌宠素材管理（R2 pet/） ---------------- */
function isWebpBytes(u8) {
  return u8 && u8.length >= 12 &&
    u8[0] === 0x52 && u8[1] === 0x49 && u8[2] === 0x46 && u8[3] === 0x46 &&
    u8[8] === 0x57 && u8[9] === 0x45 && u8[10] === 0x42 && u8[11] === 0x50;
}

async function handlePetStatus(env) {
  if (!env.FEEDBACK_BUCKET) return json({ ok: false, error: '未绑定 R2 存储桶' }, 500);
  const files = await Promise.all(PET_FILE_NAMES.map(async name => {
    let head = null;
    try {
      head = typeof env.FEEDBACK_BUCKET.head === 'function'
        ? await env.FEEDBACK_BUCKET.head('pet/' + name)
        : await env.FEEDBACK_BUCKET.get('pet/' + name);
    } catch {}
    return { name, exists: !!head, size: head ? num(head.size) : 0, version: head?.etag || '' };
  }));
  return json({ ok: true, files });
}

async function handlePetPreview(request, env) {
  if (!env.FEEDBACK_BUCKET) return new Response('未绑定存储', { status: 500 });
  const name = new URL(request.url).searchParams.get('name') || '';
  if (!PET_FILE_NAMES.includes(name)) return new Response('参数错误', { status: 400 });
  const obj = await env.FEEDBACK_BUCKET.get('pet/' + name);
  if (!obj) return new Response('未上传', { status: 404 });
  const h = new Headers({
    'Content-Type': 'image/webp',
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
  });
  if (obj.size) h.set('Content-Length', String(obj.size));
  return new Response(obj.body, { status: 200, headers: h });
}

async function handlePetUpload(request, env) {
  if (!sameOrigin(request)) return json({ ok: false, error: '禁止跨站请求' }, 403);
  if (!env.FEEDBACK_BUCKET) return json({ ok: false, error: '未绑定 R2 存储桶' }, 500);
  const ct = (request.headers.get('content-type') || '').toLowerCase();
  if (!ct.includes('multipart/form-data')) return json({ ok: false, error: '请求格式错误' }, 415);
  let form;
  try { form = await request.formData(); } catch { return json({ ok: false, error: '请求格式错误' }, 400); }
  const rawFiles = form.getAll('files').filter((f) => f && typeof f !== 'string' && f.size > 0);
  const explicitName = str(form.get('name'), 40).trim().toLowerCase();
  if (!rawFiles.length) return json({ ok: false, error: '请选择 WebP 素材文件' }, 400);
  const uploaded = [];
  for (const f of rawFiles) {
    const targetName = rawFiles.length === 1 && PET_FILE_NAMES.includes(explicitName)
      ? explicitName
      : str(f.name, 80).split(/[\/\\]/).pop().toLowerCase();
    if (!PET_FILE_NAMES.includes(targetName)) {
      return json({ ok: false, error: '文件名必须是 idle.webp、interact.webp 或 happy.webp（收到：' + targetName + '）' }, 400);
    }
    if (f.size > PET_FILE_MAX) return json({ ok: false, error: targetName + ' 超过 3MB 限制' }, 400);
    const bytes = new Uint8Array(await f.arrayBuffer());
    if (!isWebpBytes(bytes)) return json({ ok: false, error: targetName + ' 不是有效的 WebP 图片' }, 400);
    await env.FEEDBACK_BUCKET.put('pet/' + targetName, bytes, { httpMetadata: { contentType: 'image/webp' } });
    uploaded.push({ name: targetName, size: bytes.length });
  }
  return json({ ok: true, uploaded });
}

/* ---------------- 解析失败统计（只读，D1 parse_log） ---------------- */
export function pfDayList(now, n) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(dayCN(now - i * 86400000));
  return out;
}
const PF_WHERE = 'ok = 0 AND (status >= 500 OR status < 300) AND ts >= ?';
const PF_GROUP_PAGE = 1000;
async function handleFailures(request, env, db) {
  const sp = new URL(request.url).searchParams;
  const range = sp.get('days') === '7' ? 7 : 30;
  const only = PF_SITES.includes(sp.get('site') || '') ? sp.get('site') : '';
  const now = Date.now();
  const days = pfDayList(now, PF_DAYS);
  const since = Date.parse(days[days.length - 1] + 'T00:00:00+08:00');
  const since7 = Date.parse(days[6] + 'T00:00:00+08:00');
  const sinceRange = range === 7 ? since7 : since;
  // Stream grouped pages with a deterministic order. Never report a partial total.
  const grouped = db.prepare('SELECT site, CAST((ts + 28800000) / 86400000 AS INTEGER) AS d, status, reason, COUNT(*) AS n FROM parse_log WHERE ' + PF_WHERE +
    ' AND ts < ? GROUP BY site, d, status, reason ORDER BY site, d, status, reason LIMIT ? OFFSET ?');
  async function* groups() {
    for (let offset = 0; ; offset += PF_GROUP_PAGE) {
      const page = await grouped.bind(since, now + 1, PF_GROUP_PAGE, offset).all();
      yield* page.results;
      if (page.results.length < PF_GROUP_PAGE) return;
    }
  }
  const sm = await db.prepare('SELECT ts, site, url, status, reason FROM parse_log WHERE ' + PF_WHERE + (only ? ' AND site = ?' : '') + ' ORDER BY ts DESC LIMIT 120')
    .bind(...(only ? [sinceRange, only] : [sinceRange])).all();
  const sites = new Map(PF_SITES.map((s) => [s, { site: s, label: SITES[s] || s, n7: 0, n30: 0, today: 0 }]));
  const byDay = new Map(days.map((d) => [d, new Map()]));
  const reasons = new Map(), msgs = new Map();
  const dayOf = (d) => new Date(Number(d) * 86400000).toISOString().slice(0, 10);
  for await (const x of groups()) {
    const site = String(x.site || '');
    const s = sites.get(site);
    if (!s) continue;
    const msg = str(x.reason, 160);
    if (PF_SKIP_RE.test(msg)) continue;
    const n = num(x.n);
    const day = dayOf(x.d);
    const idx = days.indexOf(day);
    if (idx < 0) continue;
    s.n30 += n;
    if (idx < 7) s.n7 += n;
    if (idx === 0) s.today += n;
    if (only && site !== only) continue;
    const bd = byDay.get(day);
    bd.set(site, (bd.get(site) || 0) + n);
    if (idx >= range) continue;
    const code = pfClassify(num(x.status), msg).code;
    const c = Object.prototype.hasOwnProperty.call(PF_REASONS, code) ? code : 'other';
    reasons.set(c, (reasons.get(c) || 0) + n);
    if (msg) msgs.set(msg, (msgs.get(msg) || 0) + n);
  }
  const samples = [];
  for (const x of (sm && sm.results) || []) {
    const msg = str(x.reason, 160);
    if (PF_SKIP_RE.test(msg) || !sites.has(String(x.site))) continue;
    const c = pfClassify(num(x.status), msg);
    samples.push({
      site: x.site, siteLabel: SITES[x.site] || x.site, t: num(x.ts), url: /^https?:\/\//i.test(String(x.url || '')) ? str(x.url, 300) : '',
      code: Object.prototype.hasOwnProperty.call(PF_REASONS, c.code) ? c.code : 'other', msg: str(msg, 120), st: num(x.status), up: c.up,
    });
    if (samples.length >= 50) break;
  }
  const total = [...reasons.values()].reduce((a, b) => a + b, 0);
  const obj = (m) => Object.fromEntries([...m].filter(([k]) => PF_SITES.includes(k)));
  return json({
    ok: true, range, site: only, total,
    sites: [...sites.values()].sort((a, b) => b.n30 - a.n30 || PF_SITES.indexOf(a.site) - PF_SITES.indexOf(b.site)),
    days: days.map((d) => { const m = byDay.get(d); return { day: d, sites: obj(m), total: [...m.values()].reduce((a, b) => a + b, 0) }; }),
    reasons: [...reasons].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([code, n]) => ({ code, label: PF_REASONS[code], n })),
    msgs: [...msgs].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([msg, n]) => ({ msg, n })),
    samples, siteNames: SITES,
  });
}

/* ---------------- 解析记录 / 拉黑（D1 parse_log） ---------------- */
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const FP_RE = /^[0-9a-f]{32}$/;
const IPV4_RE = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export function normBlockValue(type, value) {
  const v = String(value == null ? '' : value).trim().toLowerCase();
  if (type === 'device') return UUID_RE.test(v) ? v : '';
  if (type === 'fp') return FP_RE.test(v) ? v : '';
  if (type !== 'ip') return '';
  if (IPV4_RE.test(v)) return v;
  if (/^[0-9a-f:.]{2,45}(::\/64)?$/.test(v) && v.includes(':')) {
    const k = ipLimitKey(v.replace(/::\/64$/, '::'));
    return /^[0-9a-f]{1,4}(:[0-9a-f]{1,4}){3}::\/64$/.test(k) ? k : '';
  }
  return '';
}
export const PREVIEW_MEDIA = ['video', 'image', 'images', 'mix', 'audio', 'live'];
export function previewCover(v) {
  const s = String(v == null ? '' : v).trim();
  if (!s || s.length > 500 || !/^https:\/\//i.test(s)) return '';
  try { const u = new URL(s); return u.protocol === 'https:' && !u.username && !u.password ? u.toString().slice(0, 500) : ''; } catch { return ''; }
}
export function previewTitle(v) {
  return Array.from(String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, 120).join('');
}
const bjStart = (day) => Date.parse(day + 'T00:00:00+08:00');
async function blockSet(db) {
  const r = await db.prepare('SELECT type, value FROM blocklist LIMIT 5000').all();
  return new Set(((r && r.results) || []).map((x) => x.type + ':' + x.value));
}
async function handleParseStats(request, env, db) {
  const sp = new URL(request.url).searchParams;
  const site = PF_SITES.includes(sp.get('site') || '') ? sp.get('site') : '';
  const now = Date.now(), days = pfDayList(now, 30);
  const since = Date.parse(days[29] + 'T00:00:00+08:00');
  const end = Date.parse(days[0] + 'T00:00:00+08:00') + 86400000;
  const r = await db.prepare('SELECT site, CAST((ts + 28800000) / 86400000 AS INTEGER) AS d, ok, COUNT(*) AS n FROM parse_log WHERE ts >= ? AND ts < ?' +
    (site ? ' AND site = ?' : '') + ' GROUP BY site, d, ok')
    .bind(since, end, ...(site ? [site] : [])).all();
  const daily = new Map(days.map(d => [d, { day: d, total: 0, fail: 0 }]));
  const sites = new Map();
  for (const row of (r && r.results) || []) {
    const name = String(row.site || '');
    const day = new Date(Number(row.d) * 86400000).toISOString().slice(0, 10);
    const d = daily.get(day);
    if (!d) continue;
    const n = num(row.n);
    d.total += n;
    if (!row.ok) d.fail += n;
    sites.set(name, (sites.get(name) || 0) + n);
  }
  return json({ ok: true, site, days: [...daily.values()].reverse(),
    sites: [...sites].map(([key, n]) => ({ site: key, label: SITES[key] || key, n })).sort((a, b) => b.n - a.n),
    siteNames: SITES });
}

async function handleParses(request, env, db) {
  const sp = new URL(request.url).searchParams;
  const where = [], args = [];
  const site = sp.get('site') || '';
  if (PF_SITES.includes(site)) { where.push('site = ?'); args.push(site); }
  const ip = str(sp.get('ip'), 64).trim().toLowerCase();
  if (ip) { where.push('ip = ?'); args.push(ip); }
  const dev = str(sp.get('device'), 64).trim().toLowerCase();
  if (dev) { where.push('device_id = ?'); args.push(dev); }
  const fp = str(sp.get('fp'), 64).trim().toLowerCase();
  if (fp) { where.push('fp = ?'); args.push(fp); }
  const from = sp.get('from') || '', to = sp.get('to') || '';
  const start = DAY_RE.test(from) ? bjStart(from) : NaN;
  const end = DAY_RE.test(to) ? bjStart(to) + 86400000 : NaN;
  if (Number.isFinite(start)) { where.push('ts >= ?'); args.push(start); }
  if (Number.isFinite(end)) { where.push('ts < ?'); args.push(end); }
  const dated = Number.isFinite(start) || Number.isFinite(end);
  const res = sp.get('result');
  if (res === 'ok') where.push('ok = 1'); else if (res === 'fail') where.push('ok = 0');
  const before = parseInt(sp.get('before') || '', 10);
  if (before > 0) {
    where.push(dated ? '(ts,id) < (SELECT ts,id FROM parse_log WHERE id=?)' : 'id < ?');
    args.push(before);
  }
  const limit = Math.min(100, Math.max(1, parseInt(sp.get('limit') || '50', 10) || 50));
  const tail = ' FROM parse_log' + (dated ? ' INDEXED BY idx_pl_ts' : '') +
    (where.length ? ' WHERE ' + where.join(' AND ') : '') +
    (dated ? ' ORDER BY ts DESC, id DESC' : ' ORDER BY id DESC') + ' LIMIT ?';
  const cols = 'id, ts, site, url, ok, status, reason, ip, country, region, city, device_id, fp, ua';
  let r;
  try {
    r = await db.prepare('SELECT ' + cols + ', cover, title, media' + tail).bind(...args, limit + 1).all();
  } catch (e) {
    if (!/no such column/i.test(String((e && e.message) || e))) throw e;
    r = await db.prepare('SELECT ' + cols + tail).bind(...args, limit + 1).all();
  }
  const list = (r && r.results) || [];
  const more = list.length > limit;
  const blocked = await blockSet(db);
  const items = list.slice(0, limit).map((x) => {
    const ip64 = ipLimitKey(x.ip || '');
    return {
      id: num(x.id), ts: num(x.ts), site: String(x.site || ''), siteLabel: SITES[x.site] || String(x.site || ''),
      url: /^https?:\/\//i.test(String(x.url || '')) ? str(x.url, 300) : '', ok: !!x.ok, status: num(x.status), reason: str(x.reason, 160),
      ip: str(x.ip, 64), ipBlockValue: normBlockValue('ip', x.ip || ''), country: str(x.country, 8), region: str(x.region, 60), city: str(x.city, 60),
      device: UUID_RE.test(String(x.device_id || '')) ? x.device_id : '', fp: FP_RE.test(String(x.fp || '')) ? x.fp : '', ua: str(x.ua, 200),
      cover: previewCover(x.cover), title: previewTitle(x.title), media: PREVIEW_MEDIA.includes(String(x.media || '')) ? String(x.media) : '',
      ipBlocked: !!x.ip && (blocked.has('ip:' + x.ip) || blocked.has('ip:' + ip64)),
      deviceBlocked: !!x.device_id && blocked.has('device:' + x.device_id),
      fpBlocked: !!x.fp && blocked.has('fp:' + x.fp),
    };
  });
  return json({ ok: true, items, more, cursor: more && items.length ? items[items.length - 1].id : null, siteNames: SITES });
}
async function handleFpStats(request, env, db) {
  const fp = normBlockValue('fp', new URL(request.url).searchParams.get('fp'));
  if (!fp) return json({ ok: false, error: '指纹格式不对（32 位十六进制）' }, 400);
  const r = await db.prepare('SELECT COUNT(*) AS n, COUNT(DISTINCT ip) AS ips, COUNT(DISTINCT device_id) AS devices FROM parse_log WHERE ts >= ? AND fp = ?')
    .bind(Date.now() - 30 * 86400000, fp).first();
  return json({ ok: true, fp, days: 30, n: num(r && r.n), ips: num(r && r.ips), devices: num(r && r.devices) });
}
async function handleBlocklistGet(request, env, db) {
  const r = await db.prepare('SELECT type, value, note, created_at FROM blocklist ORDER BY created_at DESC LIMIT 5000').all();
  return json({ ok: true, items: ((r && r.results) || []).map((x) => ({ type: x.type === 'device' || x.type === 'fp' ? x.type : 'ip', value: str(x.value, 64), note: str(x.note, 100), createdAt: num(x.created_at) })) });
}
async function handleBlock(request, env, db, add) {
  const b = await readBody(request);
  if (!b) return json({ ok: false, error: '请求格式错误' }, 400);
  const type = ['ip', 'device', 'fp'].includes(b.type) ? b.type : '';
  const value = type ? normBlockValue(type, b.value) : '';
  if (!value) return json({ ok: false, error: type === 'device' ? '设备 ID 格式不对' : type === 'fp' ? '指纹格式不对（32 位十六进制）' : 'IP 格式不对' }, 400);
  if (add) {
    const note = str(b.note, 100).replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
    await db.prepare('INSERT INTO blocklist (type, value, note, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(type, value) DO UPDATE SET note = excluded.note')
      .bind(type, value, note, Date.now()).run();
  } else {
    await db.prepare('DELETE FROM blocklist WHERE type = ? AND value = ?').bind(type, value).run();
  }
  return json({ ok: true, type, value, blocked: add });
}

/* ---------------- 附件（R2 chat/） ---------------- */
const TYPE_EXT = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/pjpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp',
  'image/heic': 'heic', 'image/heif': 'heif', 'image/avif': 'avif', 'image/bmp': 'bmp',
  'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/ogg': 'ogv', 'video/x-matroska': 'mkv',
  'video/x-msvideo': 'avi', 'video/3gpp': '3gp', 'video/3gpp2': '3g2', 'video/mpeg': 'mpg', 'video/mp2t': 'ts',
  'video/x-m4v': 'm4v', 'video/x-flv': 'flv', 'video/x-ms-wmv': 'wmv',
};
const DANGEROUS_EXT = new Set(('exe com scr pif bat cmd msi msp dll cpl sys drv ocx js mjs cjs jse vbs vbe wsf wsh hta ps1 psm1 sh bash zsh ' +
  'command app dmg pkg apk jar class py pl rb php phtml asp aspx jsp cgi html htm xhtml shtml mht mhtml svg svgz xml xsl swf ' +
  'lnk url desktop reg inf scf iso img vhd chm hlp gadget appx msix').split(' '));
export function extForType(type) {
  const t = String(type || '').trim().toLowerCase();
  if (!SAFE_ATTACH_TYPE.test(t)) return 'bin';
  if (TYPE_EXT[t]) return TYPE_EXT[t];
  if (t.startsWith('video/')) {
    const sub = t.slice(6).replace(/^x-/, '').split('+')[0];
    if (/^[a-z0-9]{1,6}$/.test(sub) && !DANGEROUS_EXT.has(sub)) return sub;
  }
  return 'bin';
}
export function downloadName(name, key, type) {
  const fromKey = String(key || '').split('/').pop() || '';
  const clean = (v) => {
    let t = String(v == null ? '' : v).normalize('NFC');
    t = t.split(/[\/\\]/).pop();
    t = t.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, '');
    t = t.replace(/["*:<>?|;,%`$]/g, '_').replace(/\s+/g, ' ').trim().replace(/^[.\s]+/, '').replace(/[.\s]+$/, '');
    const cps = Array.from(t);
    if (cps.length > 120) {
      const m = t.match(/(\.[A-Za-z0-9]{1,8})$/); const ext = m ? m[1] : '';
      t = cps.slice(0, 120 - ext.length).join('') + ext;
    }
    return t;
  };
  let out = clean(name);
  if (!out) out = clean(fromKey);
  if (!out) out = 'attachment';
  const ext = extForType(type);
  const norm = (e) => { e = String(e || '').toLowerCase(); return e === 'jpeg' ? 'jpg' : e; };
  const cur = (out.match(/\.([A-Za-z0-9]{1,8})$/) || [])[1];
  if (norm(cur) !== ext) out += '.' + ext;
  return out;
}
export function contentDisposition(name, key, type) {
  const n = downloadName(name, key, type);
  let ascii = n.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  if (!/[A-Za-z0-9]/.test(ascii.replace(/\.[A-Za-z0-9]+$/, ''))) ascii = 'attachment' + ((n.match(/\.[A-Za-z0-9]{1,8}$/) || [''])[0]);
  const enc = encodeURIComponent(n).replace(/['()*!]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  return 'attachment; filename="' + ascii + '"; filename*=UTF-8\'\'' + enc;
}
async function handleFile(request, env) {
  if (!env.FEEDBACK_BUCKET) return new Response('未绑定存储', { status: 500 });
  const sp = new URL(request.url).searchParams;
  const key = sp.get('key') || '';
  const wantDownload = sp.get('download') === '1';
  if (!FILE_KEY_RE.test(key) || key.includes('..')) return new Response('参数错误', { status: 400 });
  const obj = await readChatFile(env.FEEDBACK_BUCKET, key, request.headers.get('Range'));
  if (obj instanceof Response) return obj;
  const h = new Headers();
  h.set('Accept-Ranges', 'bytes');
  const type = String(obj.httpMetadata?.contentType || '').toLowerCase().split(';')[0].trim();
  if (SAFE_ATTACH_TYPE.test(type)) {
    h.set('Content-Type', type);
  } else {
    h.set('Content-Type', 'application/octet-stream');
    h.set('Content-Disposition', 'attachment; filename="' + key.split('/').pop().replace(/[^A-Za-z0-9._-]/g, '_') + '"');
  }
  if (wantDownload) h.set('Content-Disposition', contentDisposition(sp.get('name'), key, type));
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('Content-Security-Policy', "default-src 'none'; sandbox");
  h.set('Cross-Origin-Resource-Policy', 'same-origin');
  h.set('Referrer-Policy', 'no-referrer');
  h.set('Cache-Control', 'private, max-age=300');
  return fileResponse(obj, h);
}

/* ---------------- RedFox 余额（只读，走 alljiexi 受保护接口） ---------------- */
const REDFOX_BALANCE_URL = 'https://alljiexi.pages.dev/api/redfox-balance';

function finitePoints(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

async function handleRedfoxBalance(env) {
  const token = String((env && env.BALANCE_TOKEN) || '').trim();
  if (!token) return json({ ok: false, error: '未配置余额令牌' }, 503);
  try {
    const upstream = await fetch(REDFOX_BALANCE_URL, {
      method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(15000),
      headers: { Authorization: 'Bearer ' + token },
    });
    if (!upstream.ok) throw new Error();
    const payload = await upstream.json();
    const totalAvailablePoints = finitePoints(payload.totalAvailablePoints);
    const freeAvailablePoints = finitePoints(payload.freeAvailablePoints);
    const paidAvailablePoints = finitePoints(payload.paidAvailablePoints);
    if (totalAvailablePoints === null || freeAvailablePoints === null || paidAvailablePoints === null) throw new Error();
    const checkedAt = typeof payload.checkedAt === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(payload.checkedAt)
      ? payload.checkedAt
      : new Date().toISOString();
    return json({ ok: true, totalAvailablePoints, freeAvailablePoints, paidAvailablePoints, checkedAt });
  } catch {
    return json({ ok: false, error: '暂时无法查询余额' }, 502);
  }
}

/* ---------------- 路由 ---------------- */
export async function handleApi(request, env, context) {
  const url = new URL(request.url);
  const p = url.pathname;
  const kv = env.FEEDBACK_KV ? guardKV(env.FEEDBACK_KV) : null;
  try {
    if (p === '/api/media-event') return await recordMedia(request,env.PARSE_DB);
    if (p === '/api/turnstile-key') {
      if (request.method !== 'GET') return json({ ok: false, error: '方法不支持' }, 405);
      return json({ ok: true, ...publicTurnstile(env) });
    }
    if (p === '/api/login') return await handleLogin(request, env, kv);
    if (p === '/api/logout') return await handleLogout(request, env);
    const admin = await isAdmin(request, env);
    if (p === '/api/me') return json({
      ok: true, admin, configured: !!env.FEEDBACK_ADMIN_KEY,
      turnstile: admin ? undefined : publicTurnstile(env),
    });
    if (!admin) return json({ ok: false, code: 'NEED_LOGIN', error: '请先登录' }, 401);
    if (p === '/api/redfox-balance') {
      if (request.method !== 'GET') return json({ ok: false, error: '方法不支持' }, 405);
      return await handleRedfoxBalance(env);
    }
    if (p === '/api/file' && request.method === 'GET') return await handleFile(request, env);
    if (p === '/api/pet/status' && request.method === 'GET') return await handlePetStatus(env);
    if (p === '/api/pet/preview' && request.method === 'GET') return await handlePetPreview(request, env);
    if (p === '/api/pet/upload' && request.method === 'POST') return await handlePetUpload(request, env);

    const db = env.PARSE_DB;
    if (p === '/api/quality-invoice') {
      if(request.method!=='POST') return json({ok:false},405);
      if(!sameOrigin(request)) return json({ok:false},403);
      if(!isJson(request)) return json({ok:false},415);
      const parsed=await readJsonLimited(request,512);
      if(!parsed.ok)return json({ok:false},parsed.status);
      if(!db)return json({ok:false},503);
      if(!await setInvoice(db,parsed.data)) return json({ok:false,error:'请使用近 29 天内已结束的北京时间自然日和有效积分。'},400);
      return json({ok:true});
    }
    if (p === '/api/quality') {
      if (request.method !== 'GET') return json({ok:false},405);
      if (!db) return json({ok:false},503);
      const data = await mediaSummary(url,db);
      return data ? json(data) : json({ok:false},400);
    }
    if (p.startsWith('/api/chat/')) {
      if (!db || typeof db.prepare !== 'function') return json({ ok: false, error: '未绑定数据库（D1 PARSE_DB）' }, 500);
      if (p === '/api/chat/read' && request.method === 'POST') return await handleChatRead(request, db);
      if (p === '/api/chat/maintenance' && request.method === 'POST') {
        if (!sameOrigin(request)) return json({ ok: false }, 403);
        if (!isJson(request)) return json({ ok: false }, 415);
        const bucket = env.FEEDBACK_BUCKET;
        if (bucket && context?.waitUntil) {
          context.waitUntil(drainUploads(db, bucket).catch(() => console.warn('Chat cleanup unavailable')));
        }
        return json({ ok: true, cleanup: { ...await cleanupStatus(db), available: !!bucket } });
      }
      if (p === '/api/chat/cleanup-retry' && request.method === 'POST') {
        if (!sameOrigin(request)) return json({ ok: false, error: '禁止跨站请求' }, 403);
        if (!isJson(request)) return json({ ok: false, error: '请求格式错误' }, 415);
        const action = await readBody(request);
        if (!action || action.retry !== true || Object.keys(action).length !== 1) {
          return json({ ok: false, error: '请求参数错误' }, 400);
        }
        if (!env.FEEDBACK_BUCKET) return json({ ok: false, error: '附件存储不可用' }, 503);
        const stats = await drainUploads(db, env.FEEDBACK_BUCKET, '', Date.now(), 'retry');
        return json({ ok: true, ...stats });
      }
      if (p === '/api/chat/sessions' && request.method === 'GET') return await handleChatSessions(request, db);
      if (p === '/api/chat/messages' && request.method === 'GET') return await handleChatMessages(request, env, db);
      if (p === '/api/chat/reply' && request.method === 'POST') return await handleChatReply(request, env, db);
      if (p === '/api/chat/status' && request.method === 'POST') return await handleChatStatus(request, env, db);
      if (p === '/api/chat/session' && request.method === 'DELETE') return await handleChatDelete(request, env, db);
      return json({ ok: false, error: '方法不支持' }, 405);
    }

    if (p === '/api/failures') {
      if (!db || typeof db.prepare !== 'function') return json({ ok: false, error: '未绑定解析记录数据库（D1 PARSE_DB）' }, 500);
      if (request.method !== 'GET') return json({ ok: false, error: '方法不支持' }, 405);
      return await handleFailures(request, env, db);
    }
    if (p === '/api/parse-stats' || p === '/api/parses' || p === '/api/fp-stats' || p === '/api/blocklist' || p === '/api/block' || p === '/api/unblock') {
      if (!db || typeof db.prepare !== 'function') return json({ ok: false, error: '未绑定解析记录数据库（D1 PARSE_DB）' }, 500);
      if (p === '/api/parse-stats' && request.method === 'GET') return await handleParseStats(request, env, db);
      if (p === '/api/parses' && request.method === 'GET') return await handleParses(request, env, db);
      if (p === '/api/fp-stats' && request.method === 'GET') return await handleFpStats(request, env, db);
      if (p === '/api/blocklist' && request.method === 'GET') return await handleBlocklistGet(request, env, db);
      if ((p === '/api/block' || p === '/api/unblock') && request.method === 'POST') {
        if (!isJson(request)) return json({ ok: false, error: '请求格式错误' }, 415);
        if (!sameOrigin(request)) return json({ ok: false, error: '禁止跨站请求' }, 403);
        return await handleBlock(request, env, db, p === '/api/block');
      }
      return json({ ok: false, error: '方法不支持' }, 405);
    }
    return json({ ok: false, error: '接口不存在' }, 404);
  } catch (e) {
    if (e instanceof KeyNotAllowed) return json({ ok: false, error: '禁止访问' }, 403);
    return json({ ok: false, error: '服务器出错，请稍后重试' }, 500);
  }
}

// 所有响应统一加的安全头
export const SECURITY_HEADERS = {
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Permitted-Cross-Domain-Policies': 'none',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};
export const PAGE_CSP = "default-src 'none'; script-src 'self' https://challenges.cloudflare.com; style-src 'self'; img-src 'self' blob: https:; media-src 'self'; frame-src https://challenges.cloudflare.com; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
export function withSecurityHeaders(resp) {
  const r = new Response(resp.body, resp);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) r.headers.set(k, v);
  if (!r.headers.has('Content-Security-Policy')) r.headers.set('Content-Security-Policy', PAGE_CSP);
  if ((r.headers.get('Content-Type') || '').includes('text/html')) r.headers.set('Cache-Control', 'no-store');
  return r;
}
