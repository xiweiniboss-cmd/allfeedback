// Without a secret, parsing is disabled unless TURNSTILE_DISABLED is explicit.
function turnstileDisabled(env) {
  return /^(1|true|yes|on)$/i.test(String(env?.TURNSTILE_DISABLED || '').trim());
}
async function siteVerify(token, secret, request) {
  const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ secret, response: token, remoteip: request.headers.get('cf-connecting-ip') || '' }),
    signal: AbortSignal.timeout(10000),
    redirect: 'manual',
  });
  return response.ok ? response.json() : null;
}
async function verifyTurnstile(token, secret, request, hostname) {
  if (typeof token !== 'string' || !token || token.length > 2048) return false;
  try {
    const result = await siteVerify(token, secret, request);
    return result?.success === true && result.hostname === hostname;
  } catch { return false; }
}
async function turnstileGate(env, request, url, token = request.headers.get('X-Turnstile-Token')) {
  const secret = (env.TURNSTILE_SECRET_KEY || '').trim();
  if (!secret) return turnstileDisabled(env) ? null : json({ ok: false, error: '人机验证未配置，暂停解析' }, 503);
  if (!token) {
    const error = url.searchParams.has('turnstile') ? '请刷新页面后重新完成人机验证' : '请先完成人机验证';
    return mediaUnconsumed(request, json({ ok: false, error }, 400));
  }
  if (!await verifyTurnstile(token, secret, request, url.hostname)) {
    return mediaUnconsumed(request, json({ ok: false, error: '人机验证未通过，请重试' }, 403));
  }
  return null;
}
