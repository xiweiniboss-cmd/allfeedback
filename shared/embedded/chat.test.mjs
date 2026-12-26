// Use the actual sibling handlers with local SQLite and in-memory R2.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeChatEnv } from '../../test/helpers.mjs';

const root = new URL('../../../', import.meta.url);
const sites = {
  douyin: 'douyinqushuiyintest/_worker.js',
  kuaishou: 'kuaishoujiexi/_worker.js',
  xiaohongshu: 'xiaohongshuqushuiyintest/_worker.js',
  bilibili: 'bilibilishipinjiexitest/_worker.js',
  youtube: 'youtubejiexisite/_worker.js',
  weibo: 'weibojiexiceshi/worker.js',
  tiktok: 'Tiktokshipingjiexitest/functions/api/chat/[[route]].js',
  ins: 'insjiexi/src/live-chat.js',
};
const origin = 'https://chat.localhost';
const ip = '192.0.2.12';
const headers = { Origin: origin, 'CF-Connecting-IP': ip, 'Sec-Fetch-Site': 'same-origin' };
const fp = '0123456789abcdef'.repeat(2);

function setup(t, fetch) {
  const {env, db} = makeChatEnv();
  const bucket = env.FEEDBACK_BUCKET;
  t.after(()=>db.db.close());
  const tasks = [];
  const ctx = {waitUntil(job) { tasks.push(job); }};
  const send = (withFile = false, session = {}) => {
    const data = {body:'hello', ...session};
    const h = {...headers, 'X-Device-Fp':fp};
    let body;
    if (withFile) {
      body = new FormData();
      for (const [key, value] of Object.entries(data)) body.set(key,value);
      body.set('image',new Blob([Uint8Array.of(137,80,78,71,13,10,26,10)],{type:'image/png'}),'photo.png');
    } else {
      body = JSON.stringify(data);
      h['Content-Type']='application/json';
    }
    return fetch(new Request(origin+'/api/chat/send',{method:'POST',headers:h,body}),env,ctx);
  };
  const get = route => fetch(new Request(origin+'/api/chat/'+route,{headers}),env,ctx);
  const count = table => db.db.prepare('SELECT COUNT(*) AS n FROM '+table).get().n;
  return {db,bucket,send,get,tasks,count};
}

for(const [site,path] of Object.entries(sites)) {
  const mod=await import(new URL(path,root));
  const handler = site==='tiktok' ? (request,env,ctx)=>mod.onRequest({request,env,...ctx})
    : site==='ins' ? mod.createLiveChat('ins').handle : mod.default.fetch.bind(mod.default);
  for (const withFile of [false,true]) test(site+' rolls back an empty new session on '+(withFile?'attachment':'text')+' batch failure',async t=>{
    const {db,bucket,send,count} = setup(t,handler);
    let tried=false;
    db.batch=async()=>{tried=true;throw new Error('transaction rejected');};
    const r=await send(withFile);
    assert.equal(r.status,500);
    assert.ok(tried);
    assert.equal(count('chat_sessions'),0);
    assert.equal(count('chat_messages'),0);
    if(withFile)assert.equal(bucket.deleted.length,1);
  });
  test(site+' preserves a previous session if the next write fails',async t=>{
    const {db,bucket,send,count}=setup(t,handler);
    const first=await send(true);
    const {sessionId,token,message}=await first.json();
    assert.equal(first.status,200);
    db.db.exec('DELETE FROM rate_counter');
    db.batch=async()=>{throw new Error('rollback');};
    assert.equal((await send(true,{sessionId,token})).status,500);
    assert.equal(count('chat_sessions'),1);
    assert.equal(count('chat_messages'),1);
    assert.ok(bucket.m.has(message.attKey));
    assert.equal(bucket.deleted.length,1);
  });
  test(site+' creates no session if R2 upload fails',async t=>{
    const {db,bucket,send,count}=setup(t,handler);
    bucket.put=async()=>{throw new Error('upload failed');};
    assert.equal((await send(true)).status,500);
    assert.equal(count('chat_sessions'),0);
    assert.equal(count('chat_messages'),0);
    assert.ok(!db.log.some(sql=>sql.includes('INSERT INTO chat_sessions')));
  });
  test(site+' preserves the message when a non-batch session update fails',async t=>{
    const {db,bucket,send,count}=setup(t,handler);
    delete db.batch;
    db.db.exec("CREATE TRIGGER reject_update BEFORE UPDATE ON chat_sessions BEGIN SELECT RAISE(ABORT,'failed'); END");
    assert.equal((await send(true)).status,500);
    assert.equal(count('chat_sessions'),1);
    const row=db.db.prepare('SELECT att_key FROM chat_messages').get();
    assert.ok(bucket.m.has(row.att_key));
    assert.equal(bucket.deleted.length,0);
  });
  test(site+' preserves a committed file and session when acknowledgement is lost',async t=>{
    const {db,bucket,send,count}=setup(t,handler);
    const batch=db.batch;
    db.batch=async statements=>{await batch(statements);throw new Error('lost acknowledgement');};
    const r=await send(true);
    assert.ok(r.status===200 || r.status===500);
    assert.equal(count('chat_sessions'),1);
    const row=db.db.prepare('SELECT att_key FROM chat_messages').get();
    assert.ok(bucket.m.has(row.att_key));
    assert.equal(bucket.deleted.length,0);
  });
  test(site+' also removes an empty session without D1 batch support',async t=>{
    const {db,send,count}=setup(t,handler);
    delete db.batch;
    db.db.exec("CREATE TRIGGER reject_message BEFORE INSERT ON chat_messages BEGIN SELECT RAISE(ABORT,'failed'); END");
    assert.equal((await send()).status,500);
    assert.equal(count('chat_sessions'),0);
  });
  test(site+' checks the supplied fingerprint before creating a chat',async t=>{
    const {db,send,count}=setup(t,handler);
    db.db.prepare("INSERT INTO blocklist(type,value,created_at) VALUES('fp',?,1)").run(fp);
    assert.equal((await send()).status,403);
    assert.equal(count('chat_sessions'),0);
  });
  if (site==='ins' || site==='tiktok') continue;
  test(site+' rechecks blocks on send and keeps the last denial during a D1 read failure', async t=>{
    const {db,send,count}=setup(t,handler);
    db.db.prepare("INSERT INTO blocklist(type,value,created_at) VALUES('fp',?,1)").run(fp);
    assert.equal((await send()).status,403);
    db.db.exec('DELETE FROM blocklist');
    const prepare=db.prepare.bind(db);
    let failedReads=0;
    db.prepare=sql=>{
      if (/FROM blocklist/i.test(sql)) {
        failedReads++;
        throw new Error('read unavailable');
      }
      return prepare(sql);
    };
    assert.equal((await send()).status,403);
    assert.ok(failedReads>0);
    assert.equal(count('chat_sessions'),0);
    db.prepare=prepare;
    assert.equal((await send()).status,200);
    assert.equal(count('chat_messages'),1);
  });
  test(site+' registers stale blocklist refresh with the current request for messages and files',async t=>{
    const {db,get,tasks}=setup(t,handler);
    let time=Date.now();
    t.mock.method(Date,'now',()=>time);
    await get('messages');
    for(const route of ['messages','file']){
      const reads=()=>db.log.filter(sql=>sql.includes('FROM blocklist')).length;
      const before=reads();
      time+=61000;
      tasks.length=0;
      await get(route);
      assert.equal(reads(),before+1);
      assert.equal(tasks.length,1);
      await tasks[0];
    }
  });
}
