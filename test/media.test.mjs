import test from 'node:test';
import assert from 'node:assert/strict';
import {makeChatEnv,call,login} from './helpers.mjs';

test('cross-origin counters separate browser events from provider calls and private admin totals',async()=>{
  const {env,db} = makeChatEnv();
  const post = (body,origin='https://alljiexi.pages.dev',type='text/plain;charset=UTF-8') => call(env,'/api/media-event',{method:'POST',body,headers:{origin,'content-type':type}});
  for(const invalid of ['redfox,23','backoff,1','ready,-45','ready,1,foo','ready,3600001','x'.repeat(33)]) assert.equal((await post(invalid)).status,400);
  assert.equal((await post('failed,43','https://alljiexi.pages.dev.other.test')).status,403);
  assert.equal((await post('failed,43',undefined,'application/json')).status,415);
  assert.equal((await call(env,'/api/quality')).status,401);
  for (const n of [320,614]) {
    const r = await post('ready,'+n);
    assert.equal(r.status,204);
    assert.equal(r.headers.get('Access-Control-Allow-Origin'),'https://alljiexi.pages.dev');
  }
  const cookie = await login(env);
  const today = Math.floor((Date.now()+28800000)/86400000);
  db.db.prepare('INSERT INTO media_quality VALUES(?,?,?,?,?)').run(today-1,'alljiexi','redfox',5,0);
  db.db.prepare('INSERT INTO media_quality VALUES(?,?,?,?,?)').run(today-30,'alljiexi','failed',2,0);
  assert.equal((await call(env,'/api/quality?days=5',{cookie})).status,400);
  assert.deepEqual((await (await call(env,'/api/quality?days=1',{cookie})).json()).rows,[{site:'alljiexi',kind:'ready',n:2,ms:934}]);
  const week = await (await call(env,'/api/quality',{cookie})).json();
  assert.deepEqual(week.rows.map(r=>r.kind),['ready','redfox']);
  for(let i=0;i<41;i++) if ((await post('native,0')).status===429) return;
  assert.fail('expected write cap');
});
