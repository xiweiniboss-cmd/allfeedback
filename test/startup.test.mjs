import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { setImmediate } from 'node:timers/promises';
import { PAGE_CSP, SECURITY_HEADERS } from '../lib/app.js';

const asset = file => readFileSync(new URL('../public/' + file, import.meta.url), 'utf8');
const entry = asset('start.js').replace(/import\('\/app\.js\?v=[^']+'\)/, 'loadDashboardModule()');

test('静态资源直出仍保留页面安全头，首页不缓存，接口走 Functions', () => {
  const routes = JSON.parse(asset('_routes.json'));
  assert.ok(routes.include.includes('/api/*'));
  assert.deepEqual(routes.exclude, []);
  const headers = asset('_headers');
  const globalRules = headers.split('\n\n')[0];
  for (const [key, value] of Object.entries({ ...SECURITY_HEADERS, 'Content-Security-Policy': PAGE_CSP })) {
    assert.ok(globalRules.includes(key + ': ' + value), key);
  }
  assert.match(headers, /\n\/\n  Cache-Control: no-store/);
  assert.doesNotMatch(headers, /^\/api/m);
});

function start({ admin, compact = false, hidden = false, hash = '' }) {
  const nodes = new Map(), urls = [], dashboard = Promise.withResolvers();
  function get(id) {
    if (!nodes.has(id)) nodes.set(id, Object.assign(new EventTarget(), { hidden: true, focus() {} }));
    return nodes.get(id);
  }
  const page = { urls, get, loads: 0, dashboard, requests: [] };
  page.task = runInNewContext(entry, {
    document: { hidden, readyState: 'complete', getElementById: get },
    AbortController, setTimeout, clearTimeout, location: { hash }, matchMedia: () => ({ matches: compact }),
    fetch(path, options) {
      urls.push(path);
      page.requests.push(options);
      return Promise.resolve(Response.json({ ok: true, admin, turnstile: { required: false, siteKey: '' } }));
    },
    loadDashboardModule() { page.loads++; return dashboard.promise; }
  });
  return page;
}

test('首页身份检查与预加载模式一致，聊天请求使用默认同源凭据', async () => {
  const links = asset('index.html').match(/<link\b[^>]*href="\/api\/me"[^>]*>/g);
  assert.equal(links?.length, 1);
  assert.match(links[0], /rel="preload"/);
  assert.match(links[0], /as="fetch"/);
  assert.doesNotMatch(links[0], /crossorigin/i);
  const page = start({ admin: true });
  await page.task;
  const [me, sessions] = page.requests;
  assert.equal(page.urls[0], '/api/me');
  assert.equal(me.method, 'GET');
  assert.equal(me.mode, 'no-cors');
  assert.equal(me.credentials, 'include');
  assert.equal(sessions.mode, undefined);
  assert.equal(sessions.credentials, 'same-origin');
});

test('登录页不等后台模块，不重复请求验证配置，输入密码只预加载代码', async () => {
  const page = start({ admin: false });
  await page.task;
  assert.equal(page.get('login').hidden, false);
  assert.equal(page.loads, 0);
  page.get('loginKey').dispatchEvent(new Event('input'));
  assert.equal(page.loads, 1);
  assert.deepEqual(page.urls, ['/api/me']);
});

test('登录后先并行请求列表，只复用一次，刷新重新取数，手机不取第一条消息', async () => {
  for (const compact of [false, true]) {
    const page = start({ admin: true, compact });
    await page.task;
    const path = page.urls[1];
    assert.match(path, /^\/api\/chat\/sessions\?/);
    assert.equal(path.includes('first=1'), !compact);
    let send;
    page.dashboard.resolve({ initDashboard(request) { send = request; return () => request(path); } });
    await setImmediate();
    assert.deepEqual(page.urls, ['/api/me', path]);
    await send(path);
    assert.deepEqual(page.urls, ['/api/me', path, path]);
  }
});

test('隐藏页面和其他页签不会预取会话，后台脚本断网可重试', async () => {
  for (const opt of [{ hidden: true }, { hash: '#parses' }, { hash: '#failures' }, { hash: '#blocklist' }]) {
    const page = start({ admin: true, ...opt });
    await page.task;
    page.dashboard.reject(new Error('network'));
    await setImmediate();
    assert.deepEqual(page.urls, ['/api/me']);
    assert.equal(page.get('startupRetry').hidden, false);
  }
});
