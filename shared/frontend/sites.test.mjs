import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { createContext,runInContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { siteDirectories, isX, legacyB } from './layout.mjs';
const root=new URL('../../../',import.meta.url);
for(const entry of siteDirectories(fileURLToPath(root))) {
  const base=new URL(entry+'/',root);
  const read=file=>readFileSync(new URL(file,base),'utf8');
  test(entry+' resolves local scripts, poster assets and fonts without idle video',()=>{
    const html=read('index.html');
    if (entry !== legacyB && entry !== 'xxiazaibykele') {
      const intro = html.slice(html.indexOf('<section id="jxStory"')).split('</section>')[0];
      const anchor = entry === 'alljiexi/public' ? 'sites' : entry === 'insjiexi/public' ? 'historyPanel' : isX(entry) ? 'historyList' : 'jxHist';
      const before = html.indexOf('id="' + anchor + '"');
      assert.ok(before >= 0 && html.indexOf('<section id="jxStory"') > html.indexOf('</section>', before));
      assert.equal(intro.match(/class="story-page"/g)?.length, 4);
      assert.match(intro, /所有站共享 30 次解析机会/);
      assert.match(intro, /class="story-feedback">在线反馈/);
      for (const skin of ['rossi', 'dark', 'closure', 'paper']) {
        const path = 'intro/' + skin + '.webp';
        assert.ok(intro.includes('src="/' + path + '"'));
        assert.ok(existsSync(new URL(path, base)));
      }
      assert.equal(html.match(/<script[^>]*\bsrc="\/snow\.js(?:\?[^"]*)?"/g)?.length,1,'Load snow once');
      assert.equal(read('snow.js'),readFileSync(new URL('./snow.js',import.meta.url),'utf8'));
    }
    const coast=read('coast.css');
    const jiexi=existsSync(new URL('jiexi.css',base))?read('jiexi.css'):'';
    const css=coast+read('skins.css')+jiexi;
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
    if(entry==='bilibilitest/public'){
      // Legacy B mounts the renderer on .page and only uses the title font.
      for(const file of ['closure.webp','rossi-pet.svg','fonts/jx-pixel.woff2','fonts/orbitron-900.woff2',
        'fonts/ibm-plex-mono-400.woff2','fonts/ibm-plex-mono-500.woff2','fonts/noto-serif-sc-500.woff2']){
        assert.equal(existsSync(new URL(file,base)),false,file);
      }
    }
    if(isX(entry)){
      assert.doesNotMatch(html,/christmas-2026|data-holiday|downloadModal|corsproxy\.io|AllOrigins/i);
      for(const file of ['christmas-2026.js','style.css'])assert.ok(!existsSync(new URL(file,base)),file);
      // Without a root 404, Pages serves index.html as a 200 for removed assets.
      asset('rossi-click.js');
      if (entry === 'xxiazaibykele/public') {
        const manifest = JSON.parse(read('../package.json'));
        assert.match(manifest.scripts.build, /--outfile=public\/_worker\.js/);
        assert.ok(JSON.parse(read('_routes.json')).include.includes('/api/chat/*'));
        assert.ok(!existsSync(new URL('src',base)));
      } else {
        assert.match(read('build.mjs'),/'404\.html'/);
        assert.match(read('build.mjs'),/'rossi-click\.js'/);
      }
      assert.match(read('404.html'),/<a href="\/"/);
      assert.match(html,/复制直链/);
    }
    if(entry==='kuaishoujiexi'){
      assert.doesNotMatch(jiexi,/#(?:parseBtn|dlBtn|saveBtn)\b|\.(?:dlprog|prevstate)\b/);
      assert.match(jiexi,/#btnParse\b/);
      assert.match(jiexi,/\.jxh-head\b/);
      assert.doesNotMatch(jiexi,/^\s*\.err\s*\{[^}]*display:\s*none/m,'Keep #toast.show.err visible');
    }
    if(entry==='insjiexi/public'){
      assert.doesNotMatch(jiexi,/#saveBtn\b|\.(?:jxh|dlprog|loading|is-land)\b/);
      assert.match(jiexi,/#parseBtn:disabled\b/);
    }
    assert.doesNotMatch(coast,/\{\s*\}/);
    if(coast.includes('coast-title.woff')){
      assert.match(read('fonts/FONT-NOTICE.md'),/coast-title\.woff[\s\S]*OFL-NotoSansSC\.txt/);
      assert.match(read('fonts/OFL-NotoSansSC.txt'),/Copyright .*Adobe[\s\S]*SIL Open Font License, Version 1\.1/);
    }
    for (const img of ['closure-actor.webp','closure-plate.webp']) {
      const b=readFileSync(new URL(img,base));
      assert.equal(b.subarray(8,12).toString(),'WEBP');
      assert.ok(b.length<250000,img);
    }
  });
  if(isX(entry) || ['alljiexi/public','insjiexi/public',legacyB].includes(entry))continue;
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

for (const name of ['douyinqushuiyintest','kuaishoujiexi','bilibilishipinjiexitest',
  'xiaohongshuqushuiyintest','Tiktokshipingjiexitest']) {
  test(name+' Pages build keeps server modules, fixtures and tooling out of public assets', t=>{
    const tmp=mkdtempSync(join(tmpdir(),'site-assets-'));
    t.after(()=>rmSync(tmp,{recursive:true,force:true}));
    cpSync(new URL(name+'/',root),tmp,{
      recursive:true,
      filter:path=>!basename(path).startsWith('.') && !['node_modules','dist'].includes(basename(path)),
    });
    writeFileSync(join(tmp,'unlisted.js'),'/* private */');
    const build=()=>execFileSync(process.execPath,['build-pages.mjs'],{cwd:tmp});
    build();
    const out=join(tmp,'dist');
    writeFileSync(join(out,'stale.js'),'/* previous deployment */');
    build();
    const files=readdirSync(out);
    for (const asset of ['story.js', 'story.css', 'rossi.webp', 'dark.webp', 'closure.webp', 'paper.webp']) {
      assert.ok(existsSync(join(out, 'intro', asset)), asset);
    }
    for(const f of ['functions','lib','test','HARDENING.md','README.md','build-pages.mjs','unlisted.js','stale.js']){
      assert.ok(!files.includes(f),f);
    }
    const functions=name==='Tiktokshipingjiexitest';
    assert.equal(files.includes('_worker.js'),!functions);
    const required=['index.html','_headers','snow.js','rossi-click.js','closure-motion.js','skins.js','coast.css',
      'fonts/coast-title.woff','fonts/OFL-NotoSansSC.txt','video-save.js','pet-chat.js','jx-motion.js','jx-motion.css'];
    if(functions) required.push('app.js','history.js','media-hosts.js');
    else required.push('_worker.js');
    if(name!=='xiaohongshuqushuiyintest') required.push('coast.js');
    for(const f of required)assert.deepEqual(readFileSync(join(out,f)),readFileSync(join(tmp,f)),f);
  });
}
