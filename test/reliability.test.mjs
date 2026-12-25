import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeChatEnv, call, login } from './helpers.mjs';
const read=name=>readFileSync(new URL('../shared/media/'+name,import.meta.url),'utf8');
import { mediaTask, mediaDeadline } from '../shared/media/client.mjs';
const {mediaRanking,monitorMedia}=new Function(read('../backend/xhs-ranking.js')+'\n'+read('monitor.js')+
  '\nreturn {mediaRanking,monitorMedia};')();
const site='xiaohongshu';
const slot=()=>Math.floor(Date.now()/300000);
const day=()=>Math.floor((Date.now()+28800000)/86400000);
const date=d=>new Date(d*86400000).toISOString().slice(0,10);
const add=(env,time,route,n,ok=n,slow=0,priced=0,cost=0)=>env.PARSE_DB.db.prepare('INSERT INTO media_window VALUES(?,?,?,?,?,?,?,?,?)').run(time,site,route,n,ok,slow*9000,slow,priced,cost);

test('renewal binds input, site, origin, address and original day and is consumed at most once',async()=>{
  const env=makeChatEnv().env;
  const run=(token,input='A',ip='192.0.2.1',name=site,origin='https://one.example')=>mediaTask(new Request(origin+'/api/parse',{
    headers:{'X-Jx-Task':'1','CF-Connecting-IP':ip,...token && {'X-Jx-Renew':token}}
  }),env,{},name,input);
  const token=(await (await run()).finish(Response.json({ok:true}))).headers.get('X-Jx-Renew');
  assert.ok(token);
  for(const args of [['B'],['A','192.0.2.2'],['A',undefined,'douyin'],['A',undefined,site,'https://two.example']])
    assert.equal((await run(token,...args)).error.status,409);
  const attempts=await Promise.all([run(token),run(token)]);
  const valid=attempts.filter(task=>task.renew);
  assert.equal(valid.length,1);
  const refreshed=await valid[0].finish(Response.json({ok:true}));
  assert.equal(refreshed.headers.get('X-Jx-Renew'),null);
  assert.equal(refreshed.headers.get('X-Jx-Refreshed'),'1');
  assert.equal((await run(token)).error.status,409);
  const another=(await (await run()).finish(Response.json({ok:true}))).headers.get('X-Jx-Renew');
  env.PARSE_DB.db.exec('UPDATE media_guard SET exp=0');
  assert.equal((await run(another)).error.status,409);
  env.PARSE_DB.fail=true;
  assert.equal((await run(another)).error.status,409);
});
test('prioritise a healthy route without pruning fallbacks or changing cold starts',async()=>{
  const env=makeChatEnv().env;
  const orig=['xhs_media','xhs_detail'];
  const rank=()=>mediaRanking(env,site,orig);
  add(env,slot(),'xhs_media',4,0,4);
  assert.deepEqual(await rank(),orig);
  add(env,slot()-1,'xhs_media',6,0,6);
  add(env,slot(),'xhs_detail',10,10);
  assert.deepEqual(await rank(),[...orig].reverse());
  env.PARSE_DB.fail=true;
  assert.deepEqual(await rank(),orig);
  assert.throws(()=>mediaDeadline(0).signal(),{name:'TimeoutError'});
  assert.equal(mediaDeadline(5000).signal(AbortSignal.abort()).aborted,true);
});
test('monitor excludes open buckets, flags failures, latency, volume and confirmed spend once',async()=>{
  const env=makeChatEnv().env, t=slot();
  add(env,t-5,'rf_media',12,12,0,12,1000000);
  add(env,t-2,'rf_media',10,5,5,10,1000000);
  add(env,t,'task',100,0);
  add(env,t-1,'rf_detail',4,0,4);
  for(let i=0;i<2;i++)await monitorMedia(env.PARSE_DB,t*300000);
  const rows=await env.PARSE_DB.prepare('SELECT reason FROM media_alert ORDER BY reason').all();
  assert.deepEqual(rows.results.map(r=>r.reason),['failure','latency','spend','volume']);
});
test('only administrators can settle past days and receipts are not counted twice',async()=>{
  const env=makeChatEnv().env, cookie=await login(env), yesterday=day()-1;
  const t=yesterday*288;
  add(env,t,'parsed',2);
  add(env,t,'refreshed',1);
  add(env,t,'rf_media',3,2,0,1,500000);
  const submit=(overrides={},options={})=>call(env,'/api/quality-invoice',{method:'POST',cookie,body:{site,date:date(yesterday),points:'2.500000',...overrides},...options});
  const costs=async()=>(await (await call(env,'/api/quality?days=7',{cookie})).json()).costs[0];
  assert.equal((await costs()).unpriced,2);
  assert.equal((await submit({},{cookie:undefined})).status,401);
  assert.equal((await submit({},{headers:{origin:'https://wrong.example'}})).status,403);
  for(const invalid of [{site:'other'},{points:'1e6'},{points:'-1'},{points:'0.0000001'},{date:date(day())},{date:date(day()-30)}])
    assert.equal((await submit(invalid)).status,400);
  for(let i=0;i<2;i++)assert.equal((await submit()).status,200);
  assert.deepEqual(await costs(),{site,success:2,calls:3,unpriced:0,micros:2500000,manualDays:1});
});

test('trusted issue time and validity end at Beijing midnight, even when issuance is delayed', async t=>{
  const env = makeChatEnv().env;
  const midnight = Date.parse('2026-12-21T00:00:00+08:00');
  let now = midnight-9000;
  t.mock.method(Date,'now',()=>now);
  const run = token => mediaTask(new Request('https://one.example/api/parse',{
    headers:{'X-Jx-Task':'1','CF-Connecting-IP':'203.0.113.9',...token && {'X-Jx-Renew':token}}
  }),env,{},site,'A');
  const old = await run();
  const first = await (await run()).finish(Response.json({ok:true}));
  assert.equal(Number(first.headers.get('X-Jx-Server-Time')),now);
  assert.equal(Number(first.headers.get('X-Jx-Valid-For')),9000);
  const token = first.headers.get('X-Jx-Renew');
  assert.ok(token);
  now = midnight;
  const late = await old.finish(Response.json({ok:true}));
  assert.equal(late.headers.get('X-Jx-Renew'),null);
  // Even a stale D1 expiry cannot change the day included in the digest.
  env.PARSE_DB.db.prepare('UPDATE media_guard SET exp=?').run(midnight+3600000);
  assert.equal((await run(token)).error.status,409);
});
