import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync,existsSync } from 'node:fs';
import { createContext,runInContext } from 'node:vm';
const root=new URL('../../../',import.meta.url);
const sites=['douyinqushuiyintest','kuaishoujiexi','bilibilishipinjiexitest','youtubejiexisite',
  'xiaohongshuqushuiyintest','xxiazaibykele','Tiktokshipingjiexitest','weibojiexiceshi/public',
  'alljiexi/public','insjiexi/public','bilibilitest/public'];
for(const entry of sites) {
  if(['xxiazaibykele','bilibilitest/public'].includes(entry) && !existsSync(new URL(entry.split('/')[0],root))) continue;
  const base=new URL(entry+'/',root);
  const read=file=>readFileSync(new URL(file,base),'utf8');
  test(entry+' resolves local scripts, poster assets and fonts without idle video',()=>{
    const html=read('index.html');
    const css=read('coast.css')+read('skins.css')+(existsSync(new URL('jiexi.css',base))?read('jiexi.css'):'');
    const asset=raw=>{
      if (/^(?:https?:|data:|#|\/\/)/i.test(raw))return;
      const path=raw.replace(/^\//,'').split(/[?#]/)[0];
      assert.ok(existsSync(new URL(path,base)),entry+' missing '+raw);
    };
    for (const [,src] of html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g))asset(src);
    for (const [,src] of css.matchAll(/url\(["']?([^"'()]+)["']?\)/g))asset(src);
    assert.doesNotMatch(html+css,/press-anim-v2|coast-breeze\.svg|rossi-(?:motion|mobile)\.mp4|coast-surf/);
    assert.match(css,/@keyframes spin\b/);
    if(entry!=='bilibilitest/public')asset('closure-pet.webp');
    if(entry==='xxiazaibykele')assert.doesNotMatch(html,/christmas-2026|downloadModal/);
    for (const img of ['closure-actor.webp','closure-plate.webp']) {
      const b=readFileSync(new URL(img,base));
      assert.equal(b.subarray(8,12).toString(),'WEBP');
      assert.ok(b.length<250000,img);
    }
  });
  if(['alljiexi/public','insjiexi/public','xxiazaibykele','bilibilitest/public'].includes(entry))continue;
  test(entry+' defers the fingerprint but still attaches the completed digest',async()=>{
    const html=read('index.html');
    const js=html.includes('function prepareDeviceFp') ? html : read('app.js');
    const i=js.indexOf("var jxDeviceFp = '';");
    const j=js.indexOf('\n}',js.indexOf('function jxParseHeaders'))+2;
    assert.ok(i>=0 && j>i);
    let idle,reads=0;
    const context=createContext({TextEncoder,crypto,navigator:{},jxDeviceUuid:'id',
      window:{crypto,TextEncoder,screen:{},requestIdleCallback:f=>idle=f},
      document:{createElement(){reads++;return {getContext(){return null;}};}}});
    runInContext(js.slice(i,j),context);
    assert.equal(reads,0);
    idle();
    assert.equal(reads,1);
    for(let n=0;n<20&&!context.jxDeviceFp;n++)await new Promise(resolve=>setTimeout(resolve,5));
    assert.match(context.jxParseHeaders()['X-Device-Fp'],/^[a-f0-9]{32}$/);
  });
}
