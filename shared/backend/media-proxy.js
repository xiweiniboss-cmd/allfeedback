function secureUrl(url) {
  return url.protocol === 'https:' && !url.port && !url.username && !url.password;
}

// Legacy app shares may start with http://. Upgrade the user input only.
// Media targets and upstream redirects must already be secure.
function shareUrl(raw) {
  try {
    const url = new URL(raw);
    if (url.protocol === 'http:' && !url.port) url.protocol = 'https:';
    return secureUrl(url) ? url : null;
  } catch { return null; }
}

async function fetchAllowedHops(url, init, allows, maxHops = 5) {
  let current;
  try { current = new URL(url); } catch { return null; }
  for (let hop = 0; hop <= maxHops; hop++) {
    if (!secureUrl(current) || !allows(current)) return null;
    const response = await fetch(current.href, { ...init, redirect: 'manual' });
    const next = response.headers.get('location');
    if (response.status < 300 || response.status >= 400 || !next) return response;
    await response.body?.cancel().catch(() => {});
    try { current = new URL(next, current); } catch { return null; }
  }
  return null;
}

function contentDisposition(type, name) {
  const safe = String(name || '').replace(/[\x00-\x1f\x7f"\\/]/g, '');
  const raw = Array.from(safe).slice(0, 80).join('') || 'download';
  const ascii = raw.replace(/[^\x20-\x7e]|[;%]/g, '_');
  const star = encodeURIComponent(raw).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  return type + '; filename="' + ascii + '"; filename*=UTF-8\'\'' + star;
}

// Keep the watchdog and a possible D1 lease through EOF, cancellation or error.
// Read at most one chunk per pull, so a slow client never buffers the file.
function mediaStream(body, signal, maxBytes, release, size) {
  const reader = body.getReader();
  let active = true, total = 0, controller;
  function close() {
    if (!active) return;
    active = false;
    signal.removeEventListener('abort', abort);
    release?.();
  }
  function abort() {
    if (!active) return;
    close();
    reader.cancel(signal.reason).catch(() => {});
    controller.error(signal.reason || new Error('下载超时'));
  }
  const stream = new ReadableStream({
    start(c) {
      controller = c;
      if (signal.aborted) abort();
      else signal.addEventListener('abort', abort, { once: true });
    },
    async pull(c) {
      if (!active) return;
      try {
        const { done, value } = await reader.read();
        if (!active) return;
        if (done) {
          if (size !== null && total !== size) throw new RangeError('文件传输不完整');
          close();
          c.close();
          return;
        }
        total += value.byteLength;
        if (total > maxBytes) throw new RangeError('文件超过下载上限');
        if (size !== null && total > size) throw new RangeError('文件长度不符');
        c.enqueue(value);
      } catch (error) {
        if (!active) return;
        close();
        reader.cancel(error).catch(() => {});
        c.error(error);
      }
    },
    cancel(reason) {
      close();
      return reader.cancel(reason).catch(() => {});
    },
  });
  // Workers ignores a Content-Length supplied with an ordinary custom stream.
  if (typeof FixedLengthStream === 'function' && Number.isSafeInteger(size) && size > 0) {
    const { readable, writable } = new FixedLengthStream(size);
    stream.pipeTo(writable).catch(() => {});
    return readable;
  }
  return stream;
}

async function proxyMedia(request, url, {
  allows, headers, filename, disposition, cache = 'no-store', timeout = 90000,
  grant, maxBytes = Infinity, deniedStatus = 400,
}) {
  if (!['GET', 'HEAD'].includes(request.method)) return json({ ok: false, error: '方法不支持' }, 405);
  let target;
  try { target = new URL(url.searchParams.get('url') || ''); }
  catch { return json({ ok: false, error: '无效的下载地址' }, 400); }
  const denied = () => json({ ok: false, error: '不支持的下载地址' }, deniedStatus);
  if (!secureUrl(target) || !allows(target)) return denied();

  const lease = grant && await grant();
  if (lease instanceof Response) return lease;
  const isHead = request.method === 'HEAD';
  let transferred = false, response;
  try {
    const hard = AbortSignal.timeout(timeout);
    const signal = AbortSignal.any && request.signal ? AbortSignal.any([hard, request.signal]) : hard;
    const upstream = { ...headers, 'Accept-Encoding': 'identity' };
    const range = request.headers.get('Range') || '';
    if (/^bytes=(?:\d+-\d*|-\d+)$/.test(range)) {
      upstream.Range = range;
      const validator = request.headers.get('If-Range');
      if (validator && validator.length <= 512) upstream['If-Range'] = validator;
    }
    response = await fetchAllowedHops(target, { method: request.method, headers: upstream, signal }, allows);
    if (!response) return denied();
    const source = response.headers;
    if (response.status === 416) {
      const h = new Headers({ 'Cache-Control': 'no-store' });
      if (source.has('content-range')) h.set('Content-Range', source.get('content-range'));
      return new Response(null, { status: 416, headers: h });
    }
    if (![200, 206].includes(response.status) || (!isHead && !response.body)) {
      return json({ ok: false, error: '下载失败（HTTP ' + response.status + '）' }, 502);
    }
    if (response.status === 206 && !validMediaPart(response, request)) {
      return json({ ok: false, error: '下载分段无效，请重新下载' }, 502);
    }
    const rawLength = source.get('content-length');
    const length = rawLength === null ? null : Number(rawLength);
    if (length !== null && (!/^\d+$/.test(rawLength) || !Number.isSafeInteger(length))) {
      return json({ ok: false, error: '文件长度无效' }, 502);
    }
    if (length !== null && length > maxBytes) return json({ ok: false, error: '文件超过下载上限' }, 413);
    const type = source.get('content-type') || '';
    const h = new Headers({
      'Content-Type': /^(?:video|audio|image)\/[a-z0-9.+-]+(?:\s*;|$)/i.test(type) && !/svg/i.test(type)
        ? type : 'application/octet-stream',
      'Cache-Control': cache,
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'X-Content-Type-Options': 'nosniff',
    });
    const identity = (source.get('content-encoding') || 'identity').toLowerCase() === 'identity';
    if (identity) {
      for (const key of ['content-length', 'accept-ranges', 'etag', 'last-modified']) {
        if (source.has(key)) h.set(key, source.get(key));
      }
    }
    if (response.status === 206) {
      h.set('Content-Range', source.get('content-range'));
      h.set('Accept-Ranges', 'bytes');
    }
    if (disposition) h.set('Content-Disposition', contentDisposition(disposition, url.searchParams.get('filename') || filename));
    const body = isHead ? null : mediaStream(response.body, signal, maxBytes, lease?.release, identity ? length : null);
    const result = new Response(body, { status: response.status, headers: h });
    transferred = !isHead;
    return result;
  } catch {
    return json({ ok: false, error: '下载失败，请稍后重试' }, 502);
  } finally {
    if (!transferred) {
      lease?.release();
      await response?.body?.cancel().catch(() => {});
    }
  }
}
