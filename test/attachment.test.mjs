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

test('v2 grants are independent of counters, scoped, atomically consumed and purged on expiry', async t => {
  const db = fakeD1();
  t.after(() => db.db.close());
  const { readFileSync } = await import('node:fs');
  const migration = readFileSync(new URL('../shared/migrations/2026-12-25-attachment-grants.sql',import.meta.url),'utf8');
  db.db.exec(migration);
  db.db.exec(migration);
  db.db.exec("INSERT INTO chat_sessions(id,token_hash,site,created_at,updated_at) VALUES('ch_12345678','hash','alljiexi',1,1)");
  const key = 'chat/ch_12345678/123_abcdef12.png';
  const secret = 'a'.repeat(64);
  const grant = 'alljiexi-file:' + secret + ':GET:' + key + ':';
  const env = { PARSE_DB: db, FEEDBACK_BUCKET: { get: async () => ({
    size: 2, body: 'ok', range: { offset: 0, length: 2 },
  }) } };
  const call = version => onRequest({env,request:new Request('https://allfeedback.pages.dev/api/attachment',{
    headers:{Authorization:'Bearer '+secret,'X-Chat-Key':key,...(version ? {'X-Chat-Grant':version} : {})},
  })});
  const insert = db.db.prepare('INSERT INTO chat_attachment_grants VALUES (?,?,?)');
  insert.run('expired',1,2);
  insert.run(grant,Date.now(),Date.now()+60000);
  assert.equal(db.db.prepare('SELECT count(*) n FROM chat_attachment_grants').get().n,1);
  assert.equal((await call()).status,403);
  assert.equal((await call('3')).status,403);
  const full = await call('2');
  assert.equal(full.headers.get('X-Object-Range'), null);
  assert.equal(await full.text(),'ok');
  assert.equal((await call('2')).status,403);
  assert.equal(db.db.prepare('SELECT count(*) n FROM chat_attachment_grants').get().n,0);
});

test('relay peeks split magic bytes and passes a bounded stream to conditional R2 put', async t => {
  const db = fakeD1();
  t.after(() => db.db.close());
  const sid = 'ch_12345678', key = 'chat/' + sid + '/123_abcdef12.png';
  db.db.exec("INSERT INTO chat_sessions(id,token_hash,site,created_at,updated_at) VALUES('ch_12345678','hash','alljiexi',1,1)");
  db.db.prepare("INSERT INTO chat_uploads(att_key,session_id,state,due) VALUES(?,?,'pending',?)")
    .run(key,sid,Date.now()+60000);
  const secret = 'd'.repeat(64), type = 'image/png';
  const grant = ['alljiexi-file',secret,'PUT',key,type].join(':');
  let bytes, writes = 0;
  const bucket = {
    async put(path, stream, options) {
      assert.equal(path,key);
      assert.equal(options.onlyIf.etagDoesNotMatch,'*');
      assert.equal(options.httpMetadata.contentType,type);
      assert.ok(stream instanceof ReadableStream);
      bytes = new Uint8Array(await new Response(stream).arrayBuffer());
      writes++;
      return {key};
    },
  };
  const put = data => {
    const body = new ReadableStream({
      start(controller) {
        for (const part of [data.slice(0,2),data.slice(2,7),data.slice(7,45),data.slice(45)]) controller.enqueue(part);
        controller.close();
      },
    });
    db.db.prepare('INSERT INTO chat_attachment_grants VALUES (?,?,?)').run(grant,Date.now(),Date.now()+60000);
    const request = new Request('https://allfeedback.pages.dev/api/attachment', {
      method:'PUT', duplex:'half', body, headers:{ Authorization:'Bearer '+secret, 'X-Chat-Key':key,
        'X-Chat-Grant':'2', 'Content-Type':type, 'Content-Length':String(data.byteLength) },
    });
    return onRequest({request,env:{PARSE_DB:db,FEEDBACK_BUCKET:bucket}});
  };
  const data = new Uint8Array(256*1024).fill(1);
  assert.equal((await put(data)).status,400);
  assert.equal(writes,0);
  data.set([137,80,78,71,13,10,26,10]);
  assert.equal((await put(data)).status,204);
  assert.equal(writes,1);
  assert.deepEqual(bytes,data);
});
