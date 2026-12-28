import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { onRequest } from '../functions/api/[[route]].js';
import { makeChatEnv, login, call, ORIGIN } from './helpers.mjs';

const sessionId = 'ch_example1';
async function setup(t) {
  const { env, db } = makeChatEnv();
  t.after(() => db.db.close());
  const cookie = await login(env);
  const get = async path => {
    const response = await call(env, '/api/' + path, { cookie });
    assert.equal(response.status, 200);
    return response.json();
  };
  const seed = db.db.prepare('INSERT INTO chat_sessions (id,site,token_hash,created_at,updated_at) VALUES (?, ?, ?, 1, 1)');
  seed.run(sessionId, 'other', 'test');
  return { env, db, cookie, get, seed };
}

test('列表按相同时间戳稳定分页，其他视图仅读未读汇总，不查附件或消息正文', async t => {
  const { db, get, seed } = await setup(t);
  for (let i = 0; i < 124; i++) seed.run('ch_test_' + i, 'other', String(i));
  db.db.exec("UPDATE chat_sessions SET unread_admin=2 WHERE id='ch_example1'");
  const ids = new Set();
  for (const offset of [0,60,120]) {
    const page = await get('chat/sessions?offset=' + offset);
    if (!offset) assert.equal(page.items[0].id, sessionId);
    assert.equal(page.more, offset < 120);
    for (const item of page.items) ids.add(item.id);
  }
  assert.equal(ids.size,125);
  assert.ok(!db.log.some(sql => sql.includes('chat_uploads')));
  db.log.length = 0;
  const summary = await get('chat/sessions?summary=1');
  assert.deepEqual(summary, { ok:true, summary:{unread:2} });
  assert.ok(!db.log.some(sql => /last_msg|chat_uploads|chat_messages|chat_presence/.test(sql)));
});

test('首屏仅按需带回第一条对话的最新消息，分页和已读语义不变', async t => {
  const { db, env, get, seed } = await setup(t);
  const first = 'ch_first01';
  seed.run(first, 'douyin', 'another');
  const put = db.db.prepare("INSERT INTO chat_messages(session_id,sender,created_at) VALUES (?,'user',1)");
  for (let i = 0; i < 205; i++) put.run(first);
  put.run(sessionId);
  db.db.prepare('UPDATE chat_sessions SET unread_admin=205 WHERE id=?').run(first);
  const path = '/api/chat/sessions?first=1';
  assert.equal((await call(env, path)).status, 401);
  const initial = await get('chat/sessions?first=1&active=1');
  assert.equal(initial.items[0].id, first);
  assert.equal(initial.first.sessionId, first);
  assert.equal(initial.first.more, true);
  const latest = await get('chat/messages?sessionId=' + first + '&latest=1');
  assert.equal(latest.session.unreadAdmin, 205);
  assert.deepEqual(initial.first.messages, latest.messages);
  assert.equal(initial.first.messages.length, 200);
  assert.ok(initial.first.messages.every(m => m.sessionId === first));
  for (const query of ['', 'first=1&summary=1', 'first=1&offset=1', 'first=1&site=douyin', 'first=1&q=other']) {
    db.log.length = 0;
    assert.equal((await get('chat/sessions?' + query)).first, undefined);
    assert.ok(!db.log.some(sql => sql.includes('chat_messages')));
  }
});

test('分页先取最新 200 条，向前加载无遗漏，已读必须显式确认且不跨会话', async t => {
  const { db, env, cookie, get, seed } = await setup(t);
  const put = db.db.prepare("INSERT INTO chat_messages(session_id,sender,created_at) VALUES (?,'user',1)");
  for (let i = 0; i < 411; i++) put.run(sessionId);
  db.db.exec("UPDATE chat_sessions SET unread_admin=411");
  seed.run('ch_other01','other','different');
  put.run('ch_other01');
  const path = 'chat/messages?sessionId=' + sessionId;
  const latest = await get(path+'&latest=1&markRead=1');
  assert.equal(latest.session.unreadAdmin,411);
  assert.equal(latest.more,true);
  assert.deepEqual([latest.messages[0].id,latest.messages.at(-1).id],[212,411]);
  const older = await get(path+'&beforeId=212');
  const first = await get(path+'&beforeId=12');
  assert.equal(first.more,false);
  assert.deepEqual([...first.messages,...older.messages,...latest.messages].map(m=>m.id),Array.from({length:411},(_,i)=>i+1));
  const ack = (throughId,opts={}) => call(env,'/api/chat/read',{method:'POST',cookie,body:{sessionId,throughId},...opts});
  assert.equal((await ack(200,{cookie:''})).status,401);
  assert.equal((await ack(200,{headers:{origin:'https://example.org'}})).status,403);
  assert.equal((await ack(-1)).status,400);
  await ack(412);
  assert.equal((await get(path+'&afterId=411')).session.unreadAdmin,411);
  await ack(211);
  await ack(10);
  assert.equal((await get(path+'&afterId=411')).session.unreadAdmin,200);
});

test('共享触发器升级后，回复前插入的访客消息仍然未读，重放迁移不改历史', async t => {
  const { db, env, cookie, get } = await setup(t);
  const migration = readFileSync(new URL('../shared/migrations/2026-12-27-chat-read.sql',import.meta.url),'utf8');
  const trigger = () => db.db.prepare("SELECT sql FROM sqlite_master WHERE name='chat_submit_insert'").get().sql;
  const expected = trigger();
  db.db.exec(migration);
  assert.equal(trigger(), expected);
  db.db.exec("INSERT INTO chat_submit VALUES('operation1','fp','ch_example1','other','user','first','first','','','',0,1)");
  db.db.exec(migration);
  const reply = await call(env,'/api/chat/reply',{cookie,method:'POST',body:{sessionId,body:'reply'}});
  assert.equal(reply.status,200);
  const page = await get('chat/messages?sessionId='+sessionId);
  assert.deepEqual(page.messages.map(m=>m.body),['first','reply']);
  assert.equal(page.session.unreadAdmin,1);
  assert.equal(page.session.unreadUser,1);
});

test('维护接口独立鉴权，R2 删除由 waitUntil 接管且不阻塞列表', async t => {
  const { db, env, cookie, get } = await setup(t);
  db.db.exec("INSERT INTO chat_uploads VALUES('chat/ch_example1/a.png','ch_example1','removing',0,0)");
  const gate = Promise.withResolvers();
  env.FEEDBACK_BUCKET.delete = () => gate.promise;
  const url = '/api/chat/maintenance';
  assert.equal((await call(env,url,{method:'POST',body:{}})).status,401);
  assert.equal((await call(env,url,{cookie,method:'POST',headers:{origin:'https://example.org'},body:{}})).status,403);
  const pending = [];
  const request = new Request(ORIGIN + url, {method:'POST', headers:{cookie,origin:ORIGIN,'content-type':'application/json'},body:'{}'});
  const response = await onRequest({ request, env, waitUntil:work=>pending.push(work) });
  assert.equal(pending.length,1);
  assert.equal(response.status,200);
  assert.equal((await get('chat/sessions')).items.length,1);
  gate.resolve();
  await Promise.all(pending);
  assert.equal(db.db.prepare('SELECT state FROM chat_uploads').get().state,'done');
});

test('跨午夜乱序写入及同毫秒记录按北京时间过滤，翻页不重不漏', async t => {
  const { db, get } = await setup(t);
  const time = Date.parse('2026-12-26T00:00:00+08:00');
  const put = db.db.prepare("INSERT INTO parse_log(site,ts) VALUES ('douyin',?)");
  for (const delta of [1,86400000,0,-1,1,86399999]) put.run(time+delta);
  const path = 'parses?from=2026-12-26&to=2026-12-26&site=douyin&limit=2';
  const p1 = await get(path);
  const p2 = await get(path+'&before='+p1.cursor);
  assert.deepEqual([...p1.items,...p2.items].map(x=>x.id),[6,5,1,3]);
  assert.equal(p2.more,false);
  db.log.length=0;
  await get('parse-stats?site=douyin');
  assert.ok(db.log.some(sql=>sql.includes('AND site = ? GROUP BY site, d, ok')));
});

test('超过 5000 个失败分组仍然统计完整', async t => {
  const { db, get } = await setup(t);
  const put = db.db.prepare("INSERT INTO parse_log(site,ts,status,ok,reason) VALUES ('douyin',?,502,0,?)");
  const now = Date.now() - 1000;
  for (let i=0; i<5011; i++) put.run(now,'error-'+i);
  const result = await get('failures?site=douyin');
  assert.equal(result.total,5011);
  assert.equal(result.sites.find(x=>x.site==='douyin').n30,5011);
});
