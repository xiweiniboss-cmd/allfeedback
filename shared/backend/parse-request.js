async function readLimitedJson(request, maxBytes) {
  const large = { ok: false, status: 413, error: '请求内容过大' };
  const invalid = { ok: false, status: 400, error: '请求格式错误' };
  if (Number(request.headers.get('content-length')) > maxBytes) return large;
  if (!request.body?.getReader) return invalid;
  const reader = request.body.getReader();
  const bytes = new Uint8Array(maxBytes);
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.byteLength > maxBytes) {
        reader.cancel().catch(() => {});
        return large;
      }
      bytes.set(value, length);
      length += value.byteLength;
    }
    const data = JSON.parse(new TextDecoder().decode(bytes.subarray(0, length)));
    return data && typeof data === 'object' && !Array.isArray(data) ? { ok: true, data } : invalid;
  } catch { return invalid; }
  finally { reader.releaseLock(); }
}

async function parseRoute(request, env, ctx, url) {
  if (!['GET', 'POST'].includes(request.method)) return json({ ok: false, error: '方法不支持' }, 405);
  let body = {};
  // Bound input before parse-log clones a chunked request. The sanitized
  // request retains request.cf, headers and the input used for ticket binding.
  if (request.method === 'POST' && request.body) {
    const parsed = await readLimitedJson(request, 16384);
    if (!parsed.ok) return json({ ok: false, error: parsed.error }, parsed.status);
    body = parsed.data;
    const fields = [body.url, body.link, body.text, url.searchParams.get('url'), url.searchParams.get('text')];
    const input = fields.find(Boolean) || '';
    if (fields.some(value => value != null && value !== '' && value !== input) || typeof input !== 'string') {
      return json({ ok: false, error: '请求格式错误' }, 400);
    }
    body.url = input;
    const headers = new Headers(request.headers);
    headers.delete('content-length');
    request = new Request(request, { headers, body: JSON.stringify({ url: input }) });
  }
  return pl.wrap(request, env, ctx, () => handleParse(request, env, ctx, url, body));
}
