// Server-to-server access for alljiexi. A grant is valid for a single operation
// on one chat object. Its random bearer value never travels to the browser.
import { SAFE_ATTACH_TYPE, CHAT_IMG_MAX } from '../../lib/app.js';

export async function onRequest({ request, env }) {
  const reply = status => new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
  const key = request.headers.get('X-Chat-Key') || '';
  const match = /^chat\/(ch_[a-z0-9_]{6,64})\/\d+_[a-f0-9]{8}\.[a-z0-9]{1,8}$/.exec(key);
  const token = request.headers.get('Authorization') || '';
  const method = request.method;
  if (!match || !/^Bearer [a-f0-9]{64}$/.test(token) || !['GET','PUT','DELETE'].includes(method)) return reply(403);
  const type = method === 'PUT' ? request.headers.get('Content-Type') : '';
  const length = Number(request.headers.get('Content-Length'));
  if (method === 'PUT' && (!SAFE_ATTACH_TYPE.test(type) || !(length > 0 && length <= CHAT_IMG_MAX))) return reply(400);
  if (!env.PARSE_DB || !env.FEEDBACK_BUCKET) return reply(503);
  const grant = ['alljiexi-file', token.slice(7), method, key, type].join(':');
  const authorized = await env.PARSE_DB.prepare(
    "DELETE FROM rate_counter WHERE k=? AND exp>? AND EXISTS (SELECT 1 FROM chat_sessions WHERE id=? AND site='alljiexi') RETURNING n"
  ).bind(grant, Date.now(), match[1]).first();
  if (!authorized) return reply(403);
  const bucket = env.FEEDBACK_BUCKET;
  if (method === 'PUT') {
    const stored = await bucket.put(key, request.body, {
      httpMetadata: { contentType: type }, onlyIf: { etagDoesNotMatch: '*' },
    });
    return reply(stored ? 204 : 409);
  }
  if (method === 'DELETE') {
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
  if (obj.range) headers.set('X-Object-Range', JSON.stringify(obj.range));
  return new Response(metadata ? null : obj.body, { headers });
}
