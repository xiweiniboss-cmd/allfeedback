// Real Workers D1/R2 semantics. All data is ephemeral. All outbound services
// are test doubles, including the challenge verifier and upstream media.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = new URL('../../../', import.meta.url);
const { Miniflare, Response } = createRequire(new URL('insjiexi/package.json', root))('miniflare');
const scriptPath = repo => fileURLToPath(new URL(repo + '/worker.js',root));
const wb = 'https://weibojiexiceshi.test';
const headers = {'CF-Connecting-IP':'203.0.113.7','X-Turnstile-Token':'token','Content-Type':'application/json'};
const challenge = hostname => Response.json({success:true,hostname});
const nobody = () => { throw new Error('Unexpected upstream'); };
async function weibo(t, upstream=nobody) {
  const mf = new Miniflare({
    modules:true,modulesRoot:fileURLToPath(root),scriptPath:scriptPath('weibojiexiceshi'),compatibilityDate:'2024-01-01',
    d1Databases:['PARSE_DB'],r2Buckets:['FEEDBACK_BUCKET'],
    bindings:{TURNSTILE_SITE_KEY:'test',TURNSTILE_SECRET_KEY:'secret'},
    outboundService:async req=>{
      const u=new URL(req.url);
      if (u.hostname==='challenges.cloudflare.com' && u.pathname.endsWith('/siteverify')) {
        const token=(await req.formData()).get('response');
        return challenge(token==='token' ? 'weibojiexiceshi.test' : 'another.test');
      }
      return upstream(u);
    }
  });
  t.after(()=>mf.dispose());
  const db=await mf.getD1Database('PARSE_DB');
  await db.exec("CREATE TABLE rate_counter(k TEXT PRIMARY KEY,n INTEGER NOT NULL DEFAULT 0,last INTEGER NOT NULL DEFAULT 0,exp INTEGER NOT NULL) WITHOUT ROWID; CREATE TABLE blocklist(type TEXT,value TEXT); CREATE TABLE parse_log (id INTEGER PRIMARY KEY,ts INTEGER,site TEXT,url TEXT,ok INTEGER,status INTEGER,reason TEXT,ip TEXT,country TEXT,region TEXT,city TEXT,device_id TEXT,ua TEXT,fp TEXT,cover TEXT,title TEXT,media TEXT);");
  return {mf,db};
}

test('Weibo GET and bounded POST both validate and sign WEBP image downloads', async t=>{
  const {mf,db}=await weibo(t,u=>{
    if (u.pathname.includes('genvisitor')) return new Response('cb({"data":{"tid":"ok"}});');
    if (u.pathname.includes('visitor/visitor')) return new Response('',{headers:{'set-cookie':'SUB=anon; Path=/'}});
    if (u.pathname.includes('ajax/statuses/show')) return Response.json({ok:1,pic_ids:['1'],pic_infos:{1:{large:{url:'https://img.sinaimg.cn/mw690/1.webp'}}}});
    if (u.hostname==='img.sinaimg.cn') return new Response('mock',{headers:{'content-type':'image/webp','content-length':'4'}});
    return nobody();
  });
  const input='https://weibo.com/6105713761/5365557513950545';
  for(const method of ['GET','POST']){
    const api=wb+'/api/parse';
    const r=await mf.dispatchFetch(method==='GET'?api+'?url='+encodeURIComponent(input):api,{headers,method,...(method==='POST'?{body:JSON.stringify({url:input})}:{})});
    const j=await r.json();
    assert.equal(r.status,200,j.msg);
    const src=j.data.images[0].url;
    assert.ok(j.data.images[0].thumb.includes('wap360'));
    const query=new URLSearchParams({url:src,exp:j.data.dl.exp,sig:j.data.dl.sig[src]});
    const file=await mf.dispatchFetch(wb+'/api/dl?'+query,{headers});
    assert.equal(file.headers.get('content-length'),'4');
    assert.equal(await file.text(),'mock');
    await db.exec('DELETE FROM rate_counter;');
  }
});

async function addChatSchema(db) {
  for(const name of ['2026-12-06-live-chat','2026-12-07-chat-delivery']){
    const ddl=readFileSync(new URL('../migrations/'+name+'.sql',import.meta.url),'utf8');
    await db.exec(ddl.replace(/--.*/g,'').replace(/\s+/g,' ').trim());
  }
}

test('D1 rolls back the whole first chat write when the last statement fails and R2 is cleaned up',async t=>{
  const {mf,db}=await weibo(t);
  await addChatSchema(db);
  await db.prepare("CREATE TRIGGER fail_last BEFORE UPDATE ON chat_sessions BEGIN SELECT RAISE(ABORT,'fail update'); END").run();
  const body=new FormData();
  body.set('body','带图留言');
  body.set('image',new Blob([Uint8Array.of(137,80,78,71,13,10,26,10)],{type:'image/png'}),'image.png');
  const part=new globalThis.Response(body);
  const r=await mf.dispatchFetch(wb+'/api/chat/send',{
    method:'POST',body:await part.arrayBuffer(),
    headers:{'Content-Type':part.headers.get('Content-Type'),'CF-Connecting-IP':headers['CF-Connecting-IP'],'X-Turnstile-Token':'token','Sec-Fetch-Site':'same-origin'}
  });
  const result=await r.json();
  assert.equal(r.status,500,JSON.stringify(result));
  assert.match(result.error,/消息保存失败/);
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM chat_sessions').first('n'),0);
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM chat_messages').first('n'),0);
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM rate_counter WHERE k LIKE 'chat_hp:%'").first('n'),0);
  const r2=await mf.getR2Bucket('FEEDBACK_BUCKET');
  assert.equal((await r2.list()).objects.length,0);
});

test('Embedded chat uses D1 batch, validates host, tracks unread pages, authenticates and rechecks blocking before write',async t=>{
  const {mf,db}=await weibo(t);
  await addChatSchema(db);
  const send=(input,opts={})=>mf.dispatchFetch(wb+'/api/chat/send',{
    method:'POST',headers:{...headers,'Sec-Fetch-Site':'same-origin',...opts},body:JSON.stringify(input)
  });
  assert.equal((await send({body:'wrong site'},{'X-Turnstile-Token':'bad'})).status,403);
  const first=await send({body:'访客留言'});
  const reply=await first.json();
  assert.equal(first.status,200,JSON.stringify(reply));
  assert.equal(reply.message.id,1);
  const sid=reply.sessionId;
  const cookie=first.headers.get('set-cookie').split(';')[0];
  const r2 = await mf.getR2Bucket('FEEDBACK_BUCKET');
  const key = 'chat/'+sid+'/sample.mp4';
  await r2.put(key,'0123456789',{httpMetadata:{contentType:'video/mp4'}});
  const read = range => mf.dispatchFetch(wb+'/api/chat/file?sid='+sid+'&key='+key,
    {headers:{...headers,Cookie:cookie,Range:range}});
  const part = await read('bytes=-4');
  assert.equal(part.status,206);
  assert.equal(part.headers.get('Content-Length'),'4');
  assert.equal(part.headers.get('Content-Range'),'bytes 6-9/10');
  assert.equal(await part.text(),'6789');
  const pastEnd = await read('bytes=10-');
  assert.equal(pastEnd.status,416);
  assert.equal(pastEnd.headers.get('Content-Range'),'bytes */10');
  assert.equal((await db.prepare('SELECT unread_admin FROM chat_sessions WHERE id=?').bind(sid).first()).unread_admin,1);
  const get=(auth,afterId=0)=>mf.dispatchFetch(wb+'/api/chat/messages?sessionId='+sid+'&afterId='+afterId,{headers:{...headers,...auth}});
  assert.equal((await get({'X-Chat-Token':'a'.repeat(48)})).status,403);
  await db.prepare("WITH RECURSIVE nums(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM nums WHERE n<101) INSERT INTO chat_messages(session_id,sender,body,created_at) SELECT ?,'admin',n,1 FROM nums").bind(sid).run();
  await db.prepare('UPDATE chat_sessions SET unread_user=101 WHERE id=?').bind(sid).run();
  const unread=async()=> (await db.prepare('SELECT unread_user FROM chat_sessions WHERE id=?').bind(sid).first()).unread_user;
  const page=await (await get({Cookie:cookie})).json();
  assert.equal(page.messages.length,100);
  assert.equal(page.messages[0].body,'访客留言');
  assert.equal(await unread(),2);
  assert.equal((await (await get({Cookie:cookie},100)).json()).messages.length,2);
  assert.equal(await unread(),0);
  await db.prepare("INSERT INTO blocklist VALUES('ip',?)").bind(headers['CF-Connecting-IP']).run();
  assert.equal((await send({sessionId:sid,body:'new'},{Cookie:cookie})).status,403);
});

if (existsSync(new URL('bilibilitest/',root))) test('Legacy Bilibili binds signed stream URLs to the declared CDN, with actual rate limit bindings',async t=>{
  const mf=new Miniflare({
    modules:true,modulesRoot:fileURLToPath(root),scriptPath:scriptPath('bilibilitest'),compatibilityDate:'2026-01-01',
    ratelimits:{PARSE_LIMIT:{namespace_id:'61801',simple:{limit:15,period:60}},FILE_LIMIT:{namespace_id:'61802',simple:{limit:40,period:60}}},
    bindings:{DL_SIGN_KEY:'test'.repeat(9)},
    outboundService:async r=>{
      const u=new URL(r.url);
      if(u.pathname.includes('finger/spi'))return Response.json({data:{b_3:'a',b_4:'b'}});
      if(u.pathname.includes('/view'))return Response.json({code:0,data:{title:'test',pic:'http://a.hdslb.com/a.jpg',pages:[{cid:1,page:1}]}});
      if(u.pathname.includes('playurl'))return Response.json({code:0,data:{durl:[{url:'https://upos-a.akamaized.net/test'}]}});
      if(u.hostname==='upos-a.akamaized.net')return new Response('media',{headers:{'Content-Type':'video/mp4','Content-Length':'5'}});
      return nobody();
    }
  });
  t.after(()=>mf.dispose());
  const origin='https://legacy.test';
  const h={'CF-Connecting-IP':'2001:db8::1','Content-Type':'application/json'};
  const parse=()=>mf.dispatchFetch(origin+'/api/parse',{headers:h,method:'POST',body:JSON.stringify({url:'BV1234567890'})});
  const r=await parse();
  const j=await r.json();
  assert.equal(r.status,200,j.error);
  const file=await mf.dispatchFetch(origin+j.data.url,{headers:h});
  assert.equal(file.headers.get('content-length'),'5');
  assert.equal(await file.text(),'media');
  const bad=await mf.dispatchFetch(origin+j.data.url.replace('upos-a','upos-b'),{headers:h});
  assert.equal(bad.status,403);
  for(let i=1;i<15;i++) assert.equal((await parse()).status,200);
  assert.equal((await parse()).status,429);
});
