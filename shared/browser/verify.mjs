// Local Chromium with no external resources, accounts, upstream calls or real data.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { dirname,resolve,sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../..');
const folders=['alljiexi/public','insjiexi/public','weibojiexiceshi/public','Tiktokshipingjiexitest',
  'xiaohongshuqushuiyintest','youtubejiexisite','bilibilishipinjiexitest','douyinqushuiyintest',
  'kuaishoujiexi','xxiazaibykele','bilibilitest/public'];
const executablePath=process.env.CHROMIUM || (existsSync('/usr/bin/chromium')?'/usr/bin/chromium':undefined);
const browser=await chromium.launch({executablePath,headless:true,args:['--enable-unsafe-swiftshader']});
const origin='https://test.invalid';

async function exercise(folder,expired) {
  const directory=resolve(root,folder);
  const legacy=folder.startsWith('bilibilitest');
  const snapshot=legacy || folder==='xxiazaibykele';
  const page=await browser.newPage({
    viewport:{width:390,height:844},
    deviceScaleFactor:folder==='alljiexi/public'?2:1
  });
  const errors=[], requests=[];
  const csp=readFileSync(resolve(directory,'_headers'),'utf8').match(/Content-Security-Policy: (.*)/i)?.[1];
  page.setDefaultTimeout(8000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{
    if (m.type()==='error' && /Content Security Policy/.test(m.text())) errors.push(m.text());
  });
  try {
    // Cover both sides of the campaign deadline regardless of the machine clock.
    await page.clock.setFixedTime(new Date(expired?'2027-01-01T16:00:00Z':'2026-12-25T04:00:00Z'));
    await page.addInitScript(after=>{
      localStorage.setItem('christmas-2026:hide','1');
      if (after) localStorage.setItem('jx-skin-v1','paper');
      window.layoutShift=0;
      new PerformanceObserver(list=>{
        for (const item of list.getEntries()) if (!item.hadRecentInput) window.layoutShift+=item.value;
      }).observe({type:'layout-shift',buffered:true});
    },expired);
    await page.route('**/*',async route=>{
      const u=new URL(route.request().url());
      if(u.origin!==origin) return route.abort();
      requests.push(u.pathname);
      if(u.pathname==='/api/chat/status')return route.fulfill({json:{ok:true,humanRequired:false}});
      if(u.pathname.startsWith('/api/')) return route.fulfill({json:{
        ok:true,success:true,status:'ok',limit:20,remaining:20,used:0,items:[]
      }});
      const file=resolve(directory,u.pathname==='/'?'index.html':u.pathname.slice(1));
      if(!file.startsWith(directory+sep)||!existsSync(file)||!statSync(file).isFile()){
        errors.push('Missing local asset '+u.pathname);
        return route.fulfill({status:404,body:'missing'});
      }
      if (!expired && u.pathname==='/coast.js') await new Promise(r=>setTimeout(r,260));
      return route.fulfill({path:file,headers:u.pathname==='/'&&csp?{'Content-Security-Policy':csp}:{}});
    });
    await page.goto(origin+'/#url=https%3A%2F%2Fx.com%2Ftest%2Fstatus%2F777');
    await page.waitForTimeout(330);
    const form = page.locator('textarea:not([id*="chat" i])').first();
    const init=await page.evaluate(()=>({
      skin:document.documentElement.dataset.skin,shift:window.layoutShift,
      holiday:!!document.getElementById('christmas-2026'),
      form:document.querySelectorAll('.work-card textarea,textarea.coast-entry').length,
      overflow:document.documentElement.scrollWidth-innerWidth
    }));
    assert.equal(init.skin,expired?'paper':'rossi');
    assert.equal(init.holiday,!expired && !snapshot);
    assert.equal(requests.includes('/christmas-2026.js'),!expired&&!snapshot);
    assert.equal(requests.includes('/rossi-click.js'), !expired);
    if(!expired){
      assert.ok(init.shift < 0.05,'Layout moved '+init.shift);
      assert.equal(init.form,1);
    }
    assert.ok(init.overflow<=1);
    assert.ok(await form.isVisible(),'Visible form on initial load');
    const value='本地换肤验证';
    await form.fill(value);
    const field=await form.elementHandle();
    const change=async name=>{
      await page.locator('#skins input[value="'+name+'"]').evaluate(el=>el.click());
      await page.waitForFunction(s=>document.documentElement.dataset.skin===s,name);
      assert.equal(await field.inputValue(),value);
      assert.ok(await field.isVisible(),'Form is visible in '+name);
    };
    if(!expired && !legacy) {
      const walk=page.waitForResponse(origin+'/closure-walk.svg');
      await change('closure');
      await page.waitForSelector('#cl-motion-stage.cl-live',{state:'attached'});
      assert.equal(await (await walk).finished(),null);
      await form.click();
      await page.waitForFunction(()=>{
        const sprite=document.querySelector('.cl-pixel-click');
        if (!sprite) return false;
        const ctx=sprite.getContext('2d');
        return getComputedStyle(sprite).pointerEvents==='none'
          && !ctx.imageSmoothingEnabled
          && sprite.width===sprite.offsetWidth*Math.min(devicePixelRatio,2)
          && sprite.height===sprite.offsetHeight*Math.min(devicePixelRatio,2)
          && ctx.getImageData(0,0,sprite.width,sprite.height).data.some(Boolean);
      });
      assert.equal(await page.locator('.cl-pixel-click[aria-hidden=true]').count(),1);
      assert.ok(await field.evaluate(el=>document.activeElement===el));
      const gl=await page.evaluateHandle(()=>document.querySelector('#cl-motion-actor').getContext('webgl'));
      await change('paper');
      await page.waitForSelector('.cl-pixel-click',{state:'detached'});
      await form.click();
      assert.equal(await page.locator('.cl-pixel-click').count(),0);
      await page.waitForFunction(ctx=>ctx.isContextLost(),gl);
      await gl.dispose();
      await change('closure');
      await page.waitForSelector('#cl-motion-stage.cl-live',{state:'attached'});
      assert.equal(await page.locator('#cl-motion-actor').count(),1);
    } else if(!expired) await change('paper');
    const greeting=expired?page.waitForResponse(r=>new URL(r.url()).pathname==='/rossi-click.js'):null;
    await change('rossi');
    if (greeting) assert.equal(await (await greeting).finished(),null);
    await form.click();
    await page.waitForFunction(()=>{
      const sprite=document.querySelector('.rossi-click[aria-hidden=true]');
      const art=sprite?.shadowRoot?.querySelector('svg');
      return art?.querySelector('#clasp') && art.getCurrentTime()>0
        && getComputedStyle(sprite).pointerEvents==='none';
    });
    assert.equal(await page.locator('.rossi-click').count(),1);
    assert.equal(await page.locator('.cl-pixel-click').count(),0);
    assert.equal(requests.filter(x=>x==='/rossi-click.js').length,1);
    assert.ok(await field.evaluate(el=>document.activeElement===el));
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.waitForSelector('.rossi-click',{state:'detached'});
    await form.click();
    assert.equal(await page.locator('.rossi-click').count(),0);
    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.setViewportSize({width:1280,height:850});
    await page.waitForTimeout(100);
    assert.equal(await page.locator('.work-card textarea,textarea.coast-entry').count(),1);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth<=1));
    assert.ok(!requests.some(q=>q.endsWith('.mp4')||q.includes('breeze')||q==='/api/parse'||q.endsWith('interact.webp')));
    if(folder==='kuaishoujiexi'){
      await form.fill('无效链接');
      await page.locator('#btnParse').click();
      await page.locator('#toast.show.err').waitFor({state:'visible'});
    }
    if(folder==='Tiktokshipingjiexitest'){
      // Exercise pet-chat.js in a real module page with local, intercepted POSTs.
      await page.waitForFunction(()=>window.jxParseHeaders?.()['X-Device-Fp']);
      await page.locator('#clOpenChatBtn').evaluate(el=>el.click());
      await page.locator('#clChatInput').fill('本地对话请求头检查');
      const sending=page.waitForRequest(origin+'/api/chat/send');
      await page.locator('#clChatSendBtn').click();
      const sent=await sending;
      const fp=sent.headers()['x-device-fp'];
      assert.match(fp || '',/^[0-9a-f]{32}$/, 'Chat POST should include the module fingerprint');
      assert.equal(fp,await page.evaluate(()=>window.jxParseHeaders()['X-Device-Fp']));
    }
    assert.deepEqual(errors,[]);
    console.log(folder,expired?'expired / saved theme':'initial / CLS '+init.shift.toFixed(4),'OK');
  } finally { await page.close(); }
}
let failures=0;
try {
  for(const name of folders) {
    if(!existsSync(resolve(root,name))&&['xxiazaibykele','bilibilitest/public'].includes(name))continue;
    for (const expired of [false,true]) {
      try { await exercise(name,expired); }
      catch(e) { ++failures; console.error(name,expired?'expired':'active',e.message.slice(0,300)); }
    }
  }
} finally { await browser.close(); }
if(failures)process.exitCode=1;
