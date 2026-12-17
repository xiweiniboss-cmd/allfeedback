import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1 } from './d1.mjs';
import { onRequest } from '../functions/api/attachment.js';

test('attachment grants expire, are scoped by site, object and operation, and cannot be replayed', async () => {
  const db = fakeD1();
  const sid = 'ch_12345678';
  db.db.exec("INSERT INTO chat_sessions (id,token_hash,site,created_at,updated_at) VALUES ('ch_12345678','hash','other',1,1)");
  const key = 'chat/' + sid + '/123_abcdef12.png';
  const secret = '1'.repeat(64);
  const grant = 'alljiexi-file:' + secret + ':GET:' + key + ':';
  const env = { PARSE_DB: db, FEEDBACK_BUCKET: { get: async () => ({ size: 2, body: 'ok' }) } };
  const call = (method = 'GET', object = key) => onRequest({ env, request: new Request('https://allfeedback.pages.dev/api/attachment', {
    method, headers: { Authorization: 'Bearer ' + secret, 'X-Chat-Key': object },
  }) });
  const insert = db.db.prepare('INSERT OR REPLACE INTO rate_counter(k,n,last,exp) VALUES (?,1,0,?)');
  insert.run(grant, Date.now() + 30000);
  assert.equal((await call()).status, 403);
  db.db.exec("UPDATE chat_sessions SET site='alljiexi'");
  assert.equal((await call('DELETE')).status, 403);
  assert.equal((await call('GET', key.replace('123_', '124_'))).status, 403);
  assert.equal(await (await call()).text(), 'ok');
  assert.equal((await call()).status, 403);
  insert.run(grant, 1);
  assert.equal((await call()).status, 403);
});
