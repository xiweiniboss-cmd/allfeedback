import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fakeD1 } from './d1.mjs';
import { makeChatEnv, login, call } from './helpers.mjs';
import { drainUploads } from '../lib/chat-cleanup.js';

const sessionId = 'ch_test_001';
const seed = "INSERT INTO chat_sessions(id,token_hash,site,created_at,updated_at,unread_admin) VALUES ('ch_test_001','mock','alljiexi',1,1,3)";
async function setup(t) {
  const { env, db } = makeChatEnv();
  t.after(() => db.db.close());
  db.db.exec(seed);
  const cookie = await login(env);
  const body = new FormData();
  body.set('sessionId',sessionId);
  body.set('body','hello');
  body.set('image',new File([Uint8Array.of(137,80,78,71,13,10,26,10)],'a.png',{type:'image/png'}));
  const reply = () => call(env,'/api/chat/reply',{method:'POST',cookie,body,headers:{'Idempotency-Key':'test-retry'}});
  const remove = () => call(env,'/api/chat/session',{method:'DELETE',cookie,body:{sessionId}});
  const row = table => db.db.prepare('SELECT * FROM '+table).get();
  return { env, db, cookie, reply, remove, row, bucket:env.FEEDBACK_BUCKET };
}

for (const [operation, action] of [
  ['INSERT ON chat_messages',"ABORT,'failed'"],
  ['UPDATE ON chat_sessions',"ABORT,'failed'"],
  ['UPDATE ON chat_sessions','IGNORE'],
]) test('atomic rollback on ' + operation + ' ' + action, async t => {
  const { db, reply, row, bucket } = await setup(t);
  db.db.exec('CREATE TRIGGER fail BEFORE '+operation+' BEGIN SELECT RAISE('+action+'); END');
  assert.equal((await reply()).status,500);
  assert.equal(row('chat_messages'),undefined);
  assert.equal(row('chat_receipts'),undefined);
  const s = row('chat_sessions');
  assert.deepEqual([s.unread_admin,s.unread_user,s.last_msg,s.updated_at],[3,0,'',1]);
  const job = row('chat_uploads');
  assert.equal(job.state,'pending');
  assert.ok(bucket.m.has(job.att_key));
  await drainUploads(db,bucket,'',job.due);
  assert.ok(!bucket.m.has(job.att_key));
});

test('lost commit acknowledgement, unavailable readback, then idempotent replay', async t => {
  const { db, reply, row, bucket } = await setup(t);
  const prepare = db.prepare;
  let committed = false;
  db.prepare = sql => {
    const stmt = prepare(sql);
    if (sql.includes('INSERT INTO chat_submit')) {
      const run = stmt.run;
      stmt.run = async () => { await run(); committed = true; throw new Error('lost'); };
    }
    if (committed && sql.includes('FROM chat_receipts')) throw new Error('unavailable');
    return stmt;
  };
  assert.equal((await reply()).status,500);
  db.prepare = prepare;
  const msg = row('chat_messages');
  assert.equal(row('chat_uploads').state,'live');
  await drainUploads(db,bucket,'',Date.now()+86400000);
  assert.ok(bucket.m.has(msg.att_key));
  assert.equal((await (await reply()).json()).message.id,msg.id);
  assert.equal(row('chat_sessions').unread_user,1);
  assert.equal(db.db.prepare('SELECT count(*) n FROM chat_uploads').get().n,1);
});

test('simultaneous submissions increment unread once and protect the winner', async t => {
  const { db, reply, row, bucket } = await setup(t);
  const responses = await Promise.all([reply(),reply()]);
  const messages = await Promise.all(responses.map(async r => (await r.json()).message));
  assert.ok(messages[0].id);
  assert.deepEqual(messages[0],messages[1]);
  const s = row('chat_sessions');
  assert.deepEqual([s.unread_admin,s.unread_user,s.last_sender,s.last_msg],[3,1,'admin','hello'], 'a reply does not acknowledge a visitor message');
  assert.equal(db.db.prepare('SELECT count(*) n FROM chat_messages').get().n,1);
  // Even a stale job must not remove a referenced object.
  db.db.exec("UPDATE chat_uploads SET state='removing',due=0");
  await drainUploads(db,bucket);
  assert.ok(bucket.m.has(messages[0].attKey));
});

test('delete is atomic, failed cleanup backs off, only background cleanup retries', async t => {
  const { db, reply, remove, row, env, cookie, bucket } = await setup(t);
  const { message } = await (await reply()).json();
  const del = bucket.delete;
  bucket.delete = async () => { throw new Error('R2 unavailable'); };
  assert.equal((await (await remove()).json()).fileErrors,1);
  assert.equal(row('chat_sessions'),undefined);
  assert.equal(row('chat_messages'),undefined);
  assert.equal((await remove()).status,404);
  const job = row('chat_uploads');
  assert.equal(job.attempts,1);
  bucket.delete = del;
  await drainUploads(db,bucket,'',job.due-1);
  assert.ok(bucket.m.has(message.attKey));
  db.db.exec('UPDATE chat_uploads SET due=0');
  await call(env,'/api/chat/sessions',{cookie});
  assert.ok(bucket.m.has(message.attKey));
  await drainUploads(db,bucket);
  assert.deepEqual(bucket.deleted,[message.attKey]);
  assert.equal(row('chat_uploads').state,'done');
});

test('exponential retry limit, session scoping and cleanup fencing', async t => {
  const { db, reply, row, bucket } = await setup(t);
  bucket.put = async () => { throw new Error('timeout'); };
  assert.equal((await reply()).status,500);
  let calls = 0;
  bucket.delete = async () => { calls++; throw new Error('retry'); };
  await drainUploads(db,bucket,'ch_another',row('chat_uploads').due);
  assert.equal(calls,0);
  for (let i=0;i<8;i++) {
    const now = row('chat_uploads').due;
    await drainUploads(db,bucket,'',now);
    assert.equal(row('chat_uploads').due,now+60000*2**i);
  }
  await drainUploads(db,bucket,'',row('chat_uploads').due);
  assert.equal(calls,8);
  assert.throws(() => db.db.prepare("INSERT INTO chat_messages(session_id,sender,att_key,created_at) VALUES (?,'user',?,1)")
    .run(sessionId,row('chat_uploads').att_key), /inactive chat/);
});

test('legacy migration is repeatable, deletion preserves scoped cleanup records', () => {
  const { db } = fakeD1({schema:false});
  const migration = name => db.exec(readFileSync(new URL('../shared/migrations/'+name+'.sql',import.meta.url),'utf8'));
  migration('2026-12-06-live-chat');
  db.exec(seed);
  for (const key of ['chat/ch_test_001/a.png','chat/ch_other/b.png']) {
    db.prepare("INSERT INTO chat_messages(session_id,sender,att_key,created_at) VALUES (?,'user',?,1)").run(sessionId,key);
  }
  migration('2026-12-07-chat-delivery');
  migration('2026-12-07-chat-delivery');
  migration('2026-12-27-chat-read');
  migration('2026-12-27-chat-read');
  assert.equal(db.prepare('SELECT count(*) n FROM chat_messages').get().n,2);
  db.exec('DELETE FROM chat_sessions');
  assert.deepEqual(db.prepare('SELECT att_key FROM chat_uploads').all().map(r=>r.att_key),['chat/ch_test_001/a.png']);
  db.close();
});

test('admin range body, unsatisfiable range and storage errors', async t => {
  const { env, cookie, bucket } = await setup(t);
  const key = 'chat/ch_demo_001/v.mp4';
  bucket.m.get(key).data = Uint8Array.from({length:100},(_,i)=>i);
  const get = range => call(env,'/api/file?key='+key,{cookie,headers:{range:'bytes='+range}});
  const spy = t.mock.method(bucket,'get');
  for (const range of ['97-','-3','97-110']) {
    const r = await get(range);
    assert.equal(r.status,206);
    assert.equal(r.headers.get('Content-Length'),'3');
    assert.deepEqual([...new Uint8Array(await r.arrayBuffer())],[97,98,99]);
  }
  const invalid = await get('100-');
  assert.equal(invalid.status,416);
  assert.equal(invalid.headers.get('Content-Range'),'bytes */100');
  assert.equal(spy.mock.callCount(),3);
  spy.mock.mockImplementation(()=>{throw new Error('down');});
  assert.equal((await get('1-')).status,503);
  assert.equal(spy.mock.callCount(),4);
});

test('markRead preserves the next page and a concurrent arrival', async t => {
  const { db, env, cookie, row } = await setup(t);
  const insert = db.db.prepare("INSERT INTO chat_messages(session_id,sender,created_at) VALUES (?,'user',1)");
  for (let i=0;i<201;i++) insert.run(sessionId);
  db.db.exec('UPDATE chat_sessions SET unread_admin=201');
  const prepare = db.prepare;
  db.prepare = sql => {
    if (sql.includes('SET unread_admin=MIN')) {
      insert.run(sessionId);
      db.db.exec('UPDATE chat_sessions SET unread_admin=unread_admin+1');
    }
    return prepare(sql);
  };
  const page = await (await call(env,'/api/chat/messages?markRead=1&sessionId='+sessionId,{cookie})).json();
  assert.equal(page.messages.length,200);
  assert.equal(row('chat_sessions').unread_admin,201);
  const ack = await call(env, '/api/chat/read', { method: 'POST', cookie,
    body: { sessionId, throughId: page.messages.at(-1).id } });
  assert.equal(ack.status, 200);
  assert.equal(row('chat_sessions').unread_admin,2);
});

test('exhausted cleanup is visible and only an authenticated same-origin admin can retry due jobs', async t => {
  const { db, reply, remove, env, cookie, bucket, row } = await setup(t);
  const { message } = await (await reply()).json();
  const del = bucket.delete;
  bucket.delete = async () => { throw new Error('offline'); };
  await remove();
  for (let i = 1; i < 8; i++) await drainUploads(db, bucket, '', row('chat_uploads').due);
  bucket.delete = del;
  const status = async () => (await (await call(env, '/api/chat/maintenance', { method: 'POST', cookie, body: {} })).json()).cleanup;
  assert.deepEqual(await status(), { failed: 1, retryable: 0, quarantined: 0, available: true, earliestRetry: row('chat_uploads').due });
  const retry = (opts = {}) => call(env, '/api/chat/cleanup-retry', {
    cookie, method: 'POST', body: { retry: true }, ...opts,
  });
  assert.equal((await (await retry()).json()).files, 0);
  db.db.exec('UPDATE chat_uploads SET due=0');
  assert.equal((await status()).retryable, 1);
  assert.equal((await retry({ cookie: '' })).status, 401);
  assert.equal((await retry({ headers: { Origin: 'https://example.org' } })).status, 403);
  assert.equal((await retry({ body: { retry: true, key: message.attKey } })).status, 400);
  assert.ok(bucket.m.has(message.attKey));
  await Promise.all([retry(), retry()]);
  assert.deepEqual(bucket.deleted, [message.attKey]);
  assert.equal(row('chat_uploads').state, 'done');
  assert.equal((await status()).failed, 0);
});

test('cron runs without an admin, limits batches, and keeps valid references and malformed keys isolated', async t => {
  const { default: worker } = await import('../cleanup/worker.js');
  const { env, db, bucket, reply } = await setup(t);
  const { message } = await (await reply()).json();
  db.db.exec("UPDATE chat_uploads SET state='removing', attempts=8, due=0");
  const add = db.db.prepare("INSERT INTO chat_uploads VALUES (?,?,'removing',0,8)");
  for (let i = 0; i < 10; i++) add.run('chat/' + sessionId + '/' + i + '.png', sessionId);
  add.run('chat/ch_other_01/file.png', sessionId);
  const bindings = { PARSE_DB: db, FEEDBACK_BUCKET: bucket };
  assert.equal(worker.fetch, undefined);
  await worker.scheduled({}, bindings);
  assert.ok(bucket.deleted.length <= 8);
  await worker.scheduled({}, bindings);
  await worker.scheduled({}, bindings);
  assert.equal(new Set(bucket.deleted).size, 10);
  assert.equal(bucket.deleted.length, 10);
  assert.ok(bucket.m.has(message.attKey));
  assert.ok(bucket.deleted.every(k => k.startsWith('chat/' + sessionId + '/')));
  assert.equal(db.db.prepare('SELECT count(*) n FROM chat_uploads WHERE due=?').get(Number.MAX_SAFE_INTEGER).n, 1);
});

test('cron respects pending grace, slow probes after eight failures and late PUT confirmation', async t => {
  const { default: worker } = await import('../cleanup/worker.js');
  const { db, bucket, row } = await setup(t);
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const run = () => worker.scheduled({}, { PARSE_DB: db, FEEDBACK_BUCKET: bucket });
  db.db.prepare("INSERT INTO chat_uploads VALUES (?,?,'pending',?,0)").run('chat/' + sessionId + '/a.png',sessionId,now+1);
  const del = bucket.delete;
  let calls = 0;
  bucket.delete = async () => { calls++; throw new Error('offline'); };
  await run();
  assert.equal(calls, 0);
  for (let i = 0; i < 8; i++) {
    now = row('chat_uploads').due;
    await run();
  }
  assert.equal(calls, 8);
  now = row('chat_uploads').due + 86400000 - 1;
  await run();
  assert.equal(calls, 8);
  now++;
  await run();
  assert.equal(calls, 9);
  assert.equal(row('chat_uploads').attempts, 9);
  await run();
  assert.equal(calls, 9);
  bucket.delete = del;
  now = row('chat_uploads').due + 86400000;
  await run();
  assert.equal(row('chat_uploads').state, 'removing');
  assert.equal(row('chat_uploads').attempts, 0);
  now += 86400000;
  await run();
  assert.equal(row('chat_uploads').state, 'done');
  assert.equal(bucket.deleted.length, 2);
});
