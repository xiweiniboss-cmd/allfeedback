import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, call, login } from './helpers.mjs';
import { makeCookie } from '../lib/app.js';

const TOKEN = 'test-balance-token';
const POINTS = { totalAvailablePoints: 178.4, freeAvailablePoints: 178.4, paidAvailablePoints: 0 };
const CHECKED = '2026-11-30T15:53:47.151Z';

function okUpstream() {
  return Response.json({ ...POINTS, checkedAt: CHECKED, extra: 'ignore' });
}

test('未登录查询余额返回 401，且不请求上游', async (t) => {
  const mock = t.mock.method(globalThis, 'fetch', () => { throw new Error(); });
  const { env } = makeEnv({ BALANCE_TOKEN: TOKEN });
  const r = await call(env, '/api/redfox-balance');
  assert.equal(r.status, 401);
  const body = await r.json();
  assert.equal(body.code, 'NEED_LOGIN');
  assert.equal(mock.mock.callCount(), 0);
});

test('已登录但方法不是 GET 时返回 405，且不请求上游', async (t) => {
  const mock = t.mock.method(globalThis, 'fetch', () => { throw new Error(); });
  const { env } = makeEnv({ BALANCE_TOKEN: TOKEN });
  const cookie = await login(env);
  const r = await call(env, '/api/redfox-balance', { method: 'POST', body: {}, cookie });
  assert.equal(r.status, 405);
  assert.equal((await r.json()).error, '方法不支持');
  assert.equal(mock.mock.callCount(), 0);
});

test('已登录但未配置 BALANCE_TOKEN 时返回 503，且不请求上游', async (t) => {
  const mock = t.mock.method(globalThis, 'fetch', () => { throw new Error(); });
  for (const token of [undefined, '', '  ']) {
    const { env } = makeEnv(token === undefined ? {} : { BALANCE_TOKEN: token });
    const cookie = await login(env);
    const r = await call(env, '/api/redfox-balance', { cookie });
    assert.equal(r.status, 503);
    assert.equal(r.headers.get('Cache-Control'), 'no-store');
    const body = await r.json();
    assert.equal(body.error, '未配置余额令牌');
    assert.equal(body.ok, false);
  }
  assert.equal(mock.mock.callCount(), 0);
});

test('已登录且配置令牌时返回三个积分数和 checkedAt', async (t) => {
  const mock = t.mock.method(globalThis, 'fetch', async (target, options) => {
    assert.equal(target, 'https://alljiexi.pages.dev/api/redfox-balance');
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'manual');
    assert.equal(options.headers.Authorization, 'Bearer ' + TOKEN);
    return okUpstream();
  });
  const { env } = makeEnv({ BALANCE_TOKEN: TOKEN });
  const cookie = await login(env);
  const r = await call(env, '/api/redfox-balance', { cookie });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('Cache-Control'), 'no-store');
  const body = await r.json();
  assert.equal(body.ok, true);
  assert.deepEqual(Object.keys(body).sort(), [
    'checkedAt', 'freeAvailablePoints', 'ok', 'paidAvailablePoints', 'totalAvailablePoints',
  ]);
  assert.equal(body.totalAvailablePoints, 178.4);
  assert.equal(body.freeAvailablePoints, 178.4);
  assert.equal(body.paidAvailablePoints, 0);
  assert.equal(body.checkedAt, CHECKED);
  assert.doesNotMatch(JSON.stringify(body), /test-balance-token|ignore/);
  assert.equal(mock.mock.callCount(), 1);
});

test('未绑定 KV 时仍可查询余额', async (t) => {
  const mock = t.mock.method(globalThis, 'fetch', okUpstream);
  const { env } = makeEnv({ BALANCE_TOKEN: TOKEN, FEEDBACK_KV: null });
  const cookie = (await makeCookie(env)).split(';')[0];
  const r = await call(env, '/api/redfox-balance', { cookie });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).totalAvailablePoints, 178.4);
  assert.equal(mock.mock.callCount(), 1);
});

test('上游失败、非数字或重定向时返回 502，且不回显上游内容或令牌', async (t) => {
  const cases = [
    () => Response.json({ error: 'KEY-LEAK test-balance-token' }, { status: 401 }),
    () => Response.json({ totalAvailablePoints: '178.4', freeAvailablePoints: 178.4, paidAvailablePoints: 0, checkedAt: CHECKED }),
    () => Response.json({ totalAvailablePoints: 178.4, freeAvailablePoints: 178.4, checkedAt: CHECKED }),
    () => Response.redirect('https://example.org/elsewhere', 307),
    () => new Response('REDFOX_API_KEY leaked', { status: 500 }),
  ];
  const { env } = makeEnv({ BALANCE_TOKEN: TOKEN });
  const cookie = await login(env);
  for (const factory of cases) {
    const mock = t.mock.method(globalThis, 'fetch', factory);
    const r = await call(env, '/api/redfox-balance', { cookie });
    const text = await r.text();
    const body = JSON.parse(text);
    assert.equal(r.status, 502);
    assert.equal(body.ok, false);
    assert.equal(body.error, '暂时无法查询余额');
    assert.doesNotMatch(text, /KEY-LEAK|test-balance-token|REDFOX_API_KEY leaked|example\.org/i);
    mock.mock.restore();
  }
});

test('不跟随上游跳转，避免把令牌带到其他地址', async (t) => {
  const mock = t.mock.method(globalThis, 'fetch', async (_target, options) => {
    assert.equal(options.redirect, 'manual');
    return Response.redirect('https://example.org/elsewhere', 307);
  });
  const { env } = makeEnv({ BALANCE_TOKEN: TOKEN });
  const cookie = await login(env);
  const r = await call(env, '/api/redfox-balance', { cookie });
  assert.equal(r.status, 502);
  assert.equal(mock.mock.callCount(), 1);
});
