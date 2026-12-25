import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const sites = [
  ['douyinqushuiyintest','https://www.douyin.com/video/7300000000000000001','v.douyinvod.com'],
  ['bilibilishipinjiexitest','https://www.bilibili.com/video/BV1xx411c7mD','v.bilivideo.com'],
  ['kuaishoujiexi','https://www.kuaishou.com/short-video/3xabcdefghijk','v.kwaicdn.com'],
  ['xiaohongshuqushuiyintest','https://www.xiaohongshu.com/explore/0123456789abcdef01234567','v.xhscdn.com'],
];
let verified = 0;
const workers = sites.map(([repo,link,host]) => ({
  name:repo, compatibilityDate:'2026-10-06',
  bindings: { REDFOX_API_KEY: 'mock', TURNSTILE_SECRET_KEY: 'mock', TURNSTILE_SITE_KEY: 'mock' },
  modules:true,scriptPath:repo+'/_worker.js',d1Databases:{PARSE_DB:'quota'},
  outboundService:async req => {
    if (req.url==='https://challenges.cloudflare.com/turnstile/v0/siteverify') {
      verified++;
      return Response.json({success:true,hostname:'site.test',action:'parse'});
    }
    if (new URL(req.url).hostname === host) {
      const range = req.headers.get('Range');
      if (range) return new Response('data',{status:206,headers:{'Content-Type':'video/mp4','Content-Range':'bytes 0-3/100','ETag':'"known"','Content-Length':'4'}});
      return new Response(req.method==='HEAD'?null:'data',{status:200,headers:{'Content-Type':'video/mp4','Content-Length':'4'}});
    }
    if (new URL(req.url).hostname==='redfox.hk') {
      const url='https://'+host+'/v.mp4';
      return Response.json({code:2000,data:{resources:[{url,type:'video'}],video_url:url,srcNoMark:url}});
    }
    return new Response(null,{status:404});
  }
}));
const mf=new Miniflare(convertV4MiniflareOptions({workers,cf:{}}));
try {
  const db=await mf.getD1Database('PARSE_DB',sites[0][0]);
  await db.exec("CREATE TABLE rate_counter(k TEXT PRIMARY KEY,n INTEGER NOT NULL DEFAULT 0,last INTEGER NOT NULL DEFAULT 0,exp INTEGER NOT NULL) WITHOUT ROWID;\nCREATE TABLE blocklist(type TEXT,value TEXT,note TEXT DEFAULT '',created_at INTEGER DEFAULT 0,PRIMARY KEY(type,value));\nCREATE TABLE parse_log(id INTEGER PRIMARY KEY,ts INTEGER,site TEXT,url TEXT,ok INTEGER,status INTEGER,reason TEXT,ip TEXT,country TEXT,region TEXT,city TEXT,device_id TEXT,ua TEXT,fp TEXT);");
  for(const [repo,link,host] of sites) {
    const app = await mf.getWorker(repo);
    const headers = {'CF-Connecting-IP':'192.0.2.9','Content-Type':'application/json','X-Turnstile-Token':'test'};
    const post = await app.fetch('https://site.test/api/parse',{method:'POST',headers,body:JSON.stringify({url:link,extra:'ignored'})});
    assert.equal(post.status,200,repo+' post '+await post.text());
    const route = 'https://site.test/api/'+(repo.startsWith('xiao')?'media':'dl')+'?url='+encodeURIComponent('https://'+host+'/v.mp4');
    const media=await app.fetch(route,{headers});
    const status=media.status;
    const body=await media.text();
    assert.equal(status,200,repo+' GET '+body);
    assert.equal(body,'data');
    assert.equal(media.headers.get('Content-Length'),'4');
    const range=await app.fetch(route,{headers:{...headers,Range:'bytes=0-3'}});
    assert.equal(range.status,206,repo+' Range '+await range.text());
    assert.equal(range.headers.get('Content-Range'),'bytes 0-3/100');
    assert.equal(range.headers.get('Content-Length'),'4');
    assert.equal(range.headers.get('ETag'),'"known"');
    const head=await app.fetch(route,{method:'HEAD',headers});
    assert.equal(head.status,200); assert.equal(await head.text(),'');
    console.log(repo, 'POST / GET / Range / HEAD ok', head.headers.get('Content-Length'));
  }
  assert.equal(verified,4);
} finally { await mf.dispose(); }
