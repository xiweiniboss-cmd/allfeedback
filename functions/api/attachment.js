// Server-to-server access for alljiexi. A grant is valid for a single operation
// on one chat object. Its random bearer value never travels to the browser.
import { exactLength } from '../../shared/chat-range.js';
import { SAFE_ATTACH_TYPE, CHAT_IMG_MAX, matchAttachMagic } from '../../lib/app.js';

// Validate only the signature before handing the unmodified stream to R2.
// Cancel the peek branch without awaiting its sibling, which R2 consumes next.
async function checkedUpload(body, length, type) {
  if (!body) return null;
  const [peek, payload] = body.tee();
  const reader = peek.getReader();
  const head = new Uint8Array(Math.min(12, length));
  let used = 0;
  try {
    while (used < head.length) {
      const {done, value} = await reader.read();
      if (done || used + value.byteLength > length) break;
      const part = value.subarray(0, head.length - used);
      head.set(part, used);
      used += part.byteLength;
    }
    if (used === head.length && matchAttachMagic(type, head)) return exactLength(payload, length);
    payload.cancel().catch(() => {});
    return null;
  } finally { reader.cancel().catch(() => {}); }
}

export async function onRequest({ request, env }) {
  const reply = status => new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
  const key = request.headers.get('X-Chat-Key') || '';
  const match = /^chat\/(ch_[a-z0-9_]{6,64})\/\d+_[a-f0-9]{8}\.[a-z0-9]{1,8}$/.exec(key);
  const token = request.headers.get('Authorization') || '';
  const method = request.method;
  if (!match || !/^Bearer [a-f0-9]{64}$/.test(token) || !['GET','PUT','DELETE'].includes(method)) return reply(403);
  const type = method === 'PUT' ? (request.headers.get('Content-Type') || '').toLowerCase().split(';')[0].trim() : '';
  const length = Number(request.headers.get('Content-Length'));
  if (method === 'PUT' && (!SAFE_ATTACH_TYPE.test(type) || !(Number.isSafeInteger(length) && length > 0 && length <= CHAT_IMG_MAX))) return reply(400);
  if (!env.PARSE_DB || !env.FEEDBACK_BUCKET) return reply(503);
  const grant = ['alljiexi-file', token.slice(7), method, key, type].join(':');
  const version = request.headers.get('X-Chat-Grant');
  if (version !== null && version !== '2') return reply(403);
  const authorized = await env.PARSE_DB.prepare(version === '2'
    ? "DELETE FROM chat_attachment_grants WHERE k=? AND exp>? AND EXISTS (SELECT 1 FROM chat_sessions WHERE id=? AND site='alljiexi') RETURNING 1"
    : "DELETE FROM rate_counter WHERE k=? AND exp>? AND EXISTS (SELECT 1 FROM chat_sessions WHERE id=? AND site='alljiexi') RETURNING n"
  ).bind(grant, Date.now(), match[1]).first();
  if (!authorized) return reply(403);
  const bucket = env.FEEDBACK_BUCKET;
  if (method === 'PUT') {
    const pending = await env.PARSE_DB.prepare(
      "SELECT 1 FROM chat_uploads WHERE session_id=? AND att_key=? AND state='pending' AND due>?"
    ).bind(match[1], key, Date.now()).first();
    if (!pending) return reply(403);
    const stream = await checkedUpload(request.body, length, type);
    if (!stream) return reply(400);
    try {
      const stored = await bucket.put(key, stream, {
        httpMetadata: { contentType: type }, onlyIf: { etagDoesNotMatch: '*' },
      });
      return reply(stored ? 204 : 409);
    } finally {
      if (!stream.locked) stream.cancel().catch(() => {});
    }
  }
  if (method === 'DELETE') {
    const protectedKey = await env.PARSE_DB.prepare(`SELECT 1 FROM chat_messages WHERE att_key=?
      UNION ALL SELECT 1 FROM chat_uploads WHERE att_key=? LIMIT 1`).bind(key, key).first();
    if (protectedKey) return reply(409);
    await bucket.delete(key);
    return reply(204);
  }
  const range = request.headers.get('X-Chat-Range');
  const metadata = request.headers.get('X-Chat-Metadata') === '1';
  const obj = metadata ? await bucket.head(key) : await bucket.get(key, range ? { range: JSON.parse(range) } : undefined);
  if (!obj) return reply(404);
  const headers = new Headers({
    'Content-Type': 'application/octet-stream', 'Cache-Control': 'private, no-store',
    'X-Object-Size': String(obj.size), 'X-Object-Type': obj.httpMetadata?.contentType || '',
    'Content-Security-Policy': "default-src 'none'; sandbox",
  });
  if (!metadata && range && obj.range) {
    if ((obj.body?.byteLength ?? obj.body?.size ?? obj.range.length) !== obj.range.length) return reply(503);
    headers.set('X-Object-Range', JSON.stringify(obj.range));
    headers.set('Content-Length', String(obj.range.length));
  }
  return new Response(metadata ? null : obj.body, { headers });
}
