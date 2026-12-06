import test from 'node:test';
import assert from 'node:assert/strict';
import { guardKV, KeyNotAllowed } from '../lib/app.js';
import { memKV } from './helpers.mjs';

test('guardKV：仅允许登录失败计数键，其他任何键一律拒绝', async () => {
  const raw = memKV({ fb_1: '{}', sess_a: 'S', conv_b: 'C', fbstatus_v1: '{}' });
  const kv = guardKV(raw);
  assert.equal(await kv.get('admfail_allfeedback_1.2.3.4'), null);
  await kv.put('admfail_allfeedback_1.2.3.4', '1', { expirationTtl: 900 });
  assert.equal(await kv.get('admfail_allfeedback_1.2.3.4'), '1');

  for (const k of ['fb_1', 'sess_a', 'conv_b', 'fbstatus_v1', 'admfail_other.host_1.2.3.4']) {
    await assert.rejects(kv.get(k), KeyNotAllowed, 'get ' + k);
    await assert.rejects(kv.put(k, 'x'), KeyNotAllowed, 'put ' + k);
    await assert.rejects(kv.delete(k), KeyNotAllowed, 'delete ' + k);
  }
  await assert.rejects(kv.list({}), KeyNotAllowed);
  await assert.rejects(kv.list({ prefix: 'fb_' }), KeyNotAllowed);
  await assert.rejects(kv.list({ prefix: 'sess_' }), KeyNotAllowed);
  assert.ok(raw.m.has('sess_a') && raw.m.has('conv_b'));
});
