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

function start({ admin, compact = false, hidden = false, hash = '', skin = 'rossi' }) {
  const nodes = new Map(), urls = [], dashboard = Promise.withResolvers();
  function get(id) {
    if (!nodes.has(id)) nodes.set(id, Object.assign(new EventTarget(), { hidden: true, focus() {} }));
    return nodes.get(id);
  }
  const cover = get('loginCover');
  cover.dataset = { src: '/rossi/airmail-cover.webp' };
  cover.previousElementSibling = { dataset: { srcset: '/rossi/cover.avif' } };
  const page = { urls, get, loads: 0, dashboard, requests: [], cover };
  page.task = runInNewContext(entry, {
    document: { hidden, readyState: 'complete', documentElement: { dataset: { skin } }, getElementById: get },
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

test('每次启动只从同源检查一次身份，不预加载或缓存过期的会话状态', async () => {
  assert.doesNotMatch(asset('index.html'), /<link\b[^>]*href="\/api\/me"/);
  const page = start({ admin: true });
  await page.task;
  assert.equal(page.urls.filter(path => path === '/api/me').length, 1);
  assert.equal(page.urls[0], '/api/me');
  const [me] = page.requests;
  assert.equal(me.method, 'GET');
  assert.equal(me.cache, 'no-store');
  assert.equal(me.credentials, 'same-origin');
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

test('仅显示洛茜登录页时才指定封面地址，不让浏览器预取隐藏的图片', async () => {
  const picture = asset('index.html').match(/<picture class="login-cover"[^>]*>[\s\S]*?<\/picture>/)[0];
  assert.doesNotMatch(picture, /\ssrc(set)?=/);
  for (const skin of ['light', 'dark', 'rossi']) {
    for (const admin of [true, false]) {
      const page = start({ skin, admin });
      await page.task;
      const visible = !admin && skin === 'rossi';
      assert.equal(page.cover.src, visible ? '/rossi/airmail-cover.webp' : undefined);
      assert.equal(page.cover.previousElementSibling.srcset, visible ? '/rossi/cover.avif' : undefined);
    }
  }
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
