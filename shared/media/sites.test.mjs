// Run from the ten sibling checkouts. Exercise the real page handlers with
// delayed challenges and local responses. No site scripts are loaded remotely.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {setImmediate as flush} from 'node:timers/promises';

const read = path => readFileSync(new URL('../../../'+path,import.meta.url),'utf8');
const video = read('allfeedback/shared/media/video-save.js');
const repos = ['douyinqushuiyintest','bilibilishipinjiexitest','Tiktokshipingjiexitest','youtubejiexisite',
  'kuaishoujiexi','xiaohongshuqushuiyintest','weibojiexiceshi','alljiexi','insjiexi'];
function section(source, start, end) {
  const a = source.indexOf(start), b = source.indexOf(end,a+start.length);
  assert.ok(a>=0 && b>a, start+' … '+end);
  return source.slice(a,b);
}
const noop = ()=>{};
const A = 'https://www.tiktok.com/@a/video/7300000000000000001';
const B = A+'2';
for (const repo of repos) test(repo+' v12: real parse, verification, manual renewal and input paths', async()=>{
  const all = repo==='alljiexi', ins = repo==='insjiexi', wb = repo==='weibojiexiceshi';
  const ks = repo==='kuaishoujiexi', xhs = repo==='xiaohongshuqushuiyintest', yt = repo==='youtubejiexisite';
  const tk = repo==='Tiktokshipingjiexitest';
  const dir = repo+(all || ins || wb?'/public/':'/');
  const html = read(dir+'index.html');
  assert.equal(read(dir+'video-save.js'),video);
  assert.match(html,/\/video-save\.js\?v=12"/);
  const source = tk ? read(dir+'app.js')+'\n'+read(dir+'history.js') :
    all || ins || wb ? read(dir+(all?'app.mjs':'app.js')) : html;
  const inputId = all || wb ? 'input' : xhs?'linkInput':'urlInput';
  const parseId = all?'goBtn':wb || ks?'btnParse':'parseBtn';
  const pasteId = wb || ks?'btnPaste':'pasteBtn';
  const clearId = wb || ks?'btnClear':tk || all || ins?'clearBtn':'coastClear';
  for(const id of [inputId,parseId,pasteId]) assert.ok(html.includes('id="'+id+'"'),id);
  let action, challenge, rejectRenewal = true, now = Date.parse('2026-12-20T12:00:00+08:00');
  const nodes = {}, requests = [], errors = [];
  function element(){
    const node = new EventTarget();
    return Object.assign(node,{
      children:[],style:{setProperty:noop},dataset:{},parentElement:{append:noop},maxLength:4096,
      append:noop,appendChild:noop,replaceChildren:noop,removeAttribute:noop,setAttribute:noop,focus:noop,
      click(){if (!node.disabled) {node.dispatchEvent(new Event('click')); node.onclick?.();}},
      after(item){if (item.type==='button') action=item;},
      remove(){if(action===node) action=null;}
    });
  }
  const get = id => nodes[id] ??= element();
  const input = get(inputId), parseBtn = get(parseId);
  input.value = '  '+A+'  ';
  const document = {head:element(),createElement:element,querySelector:get,addEventListener:noop,
    getElementById:id=>html.includes('id="'+id+'"')?get(id):null};
  const verify = () => { challenge = Promise.withResolvers(); return challenge.promise; };
  const quotaSync = {begin:()=>({signal:new AbortController().signal,received:noop,finish:noop})};
  const context = {
    document, File, URL, Event, Response, TextDecoder, AbortController, AbortSignal, crypto,
    location:{href:'https://local.test/'}, Date:{now:()=>now},setTimeout:noop,clearTimeout:noop,
    navigator:{clipboard:{readText:async()=>B}},addEventListener:noop,showOriginalWork:noop,
    $:get,$j:get,say:noop,CFG:{input:inputId,btn:parseId},parseBtn,urlInput:input,input,quotaSync,
    loading:element(),resultBox:element(),result:element(),resultEl:element(),renderResult:noop,
    resetParseBtn(){parseBtn.disabled=false;},setParseBtn(_,disabled){parseBtn.disabled=disabled;},
    closeSheet:noop,pendingProbe:null,currentData:null,clearMedia:noop,cancelBatch:noop,histEntry:()=>({url:A}),
    API:'/api/parse?url=',deviceId:'',jxParseHeaders:h=>h || {},hideError:noop,showError(e){if(tk) parseBtn.disabled=false; errors.push(e);},toast:noop,
    JxTsParse:{token:verify,remove:noop},humanReady:verify,activeDownload:null,retireParseTs:noop,
    humanToken:()=> 'pass',humanDone:noop,extractUrl:x=>x,isKsUrl:()=>true,
    SITES:[],targetHref:()=> '/',detect:url=>({ok:true,url:url.trim(),site:{redfox:true}}),verifyVisitor:verify,
    localHistory:()=>({remember:noop}),instagramLink:value=>({url:value.trim()}),downloadControls:()=>({clear:noop,select:noop}),
    verificationBox:(_,__,update)=>({cancel:noop,start(){verify().then(token=>update({token}));}}),
    fetchStatus:async()=>({ready:true,remaining:29,total:1}),matchMedia:()=>({matches:false}),
    async fetch(path,init) {
      const url = init.method==='POST'?JSON.parse(init.body).url:new URL(path,'https://local.test').searchParams.get('url');
      const ticket = init.headers['X-Jx-Renew'];
      requests.push([url,ticket]);
      if (ticket && rejectRenewal) {
        rejectRenewal=false;
        return Response.json({error:'verify',msg:'verify',code:-1},{status:403,headers:{'X-Jx-Renew-State':'unconsumed'}});
      }
      const data = {ok:true,code:wb?200:0,data:{},items:[{type:'video',id:'mock'}],total:1,remaining:29};
      return Response.json(data,{headers:ticket?{'X-Jx-Refreshed':'1'}:
        {'X-Jx-Renew':'ticket','X-Jx-Server-Time':String(now),'X-Jx-Valid-For':'10000'}});
    }
  };
  context.window=context;
  const run = code=>runInNewContext(code,context);
  run(video);
  const part = (a,b)=>section(source,a,b);
  if (all) {
    run(part('function el(', '/* ---------- 站点卡片')+source.slice(source.indexOf('const MSG =')));
    parseBtn.onclick = ()=>get('form').dispatchEvent(new Event('submit'));
  } else if (ins) {
    run(part('const byId =','const prefill ='));
  } else if (wb) {
    run(part('var busy=false;\nasync function doParse','function renderResult(d)')+
      part("$('btnParse').onclick=function()", "$('lbClose').onclick"));
  } else if (ks) {
    run(part("$('btnPaste').addEventListener('click'",'function renderResult(j)'));
  } else if (xhs) {
    run(part('async function doParse()', 'function esc(s)')+"$('parseBtn').onclick=doParse;"+
      part("$('pasteBtn').onclick = async", '// 每日解析配额显示'));
  } else {
    run(part('  parseBtn.onclick = function(){',yt?'  // 1080P':'\n  };')+(yt?'':'\n  };'));
    run(part("$('pasteBtn').onclick = function(){",tk?'  function dlProxy':'\n  };')+(tk?'':'\n  };'));
  }
  if (clearId==='coastClear') {
    const file = read(dir+(xhs?'skins.js':'coast.js'));
    const start = xhs?"select('#coastClear').onclick = ":"reset.onclick = ";
    get(clearId).onclick = run(section(file,start,'\n    };').slice(start.length)+'\n    }');
  }
  if (!ins && !all) run(part('  function reparse(url){','  toggle.addEventListener'));
  const expire = ()=>context.JxParseFetch.download()('expired');
  const solve = async()=>{challenge.resolve('pass'); await flush(); await flush();};
  parseBtn.click();
  await solve();
  assert.deepEqual(requests,[[A,undefined]],errors.join());
  expire();
  const original = action;
  original.onclick();
  original.onclick();
  await solve();
  assert.deepEqual(requests,[[A,undefined],[A,'ticket']]);
  assert.ok(action && !action.disabled);
  action.onclick();
  await solve();
  assert.deepEqual(requests,[[A,undefined],[A,'ticket'],[A,'ticket']]);
  expire();
  assert.ok(!action);
  for (const edit of ['expire','paste','clear','manual',...(all || ins ? [] : ['history'])]) {
    parseBtn.click();
    await solve();
    expire();
    assert.ok(action,edit+' '+errors.join());
    const n=requests.length;
    action.onclick();
    if (edit==='expire') now+=11000;
    else if (edit==='paste') {get(pasteId).click(); await flush(); assert.equal(input.value,B);}
    else if (edit==='clear') {get(clearId).click(); assert.equal(input.value,'');}
    else if (edit==='history') {run('reparse("B")'); assert.equal(input.value,'B');}
    else {input.value=B;input.dispatchEvent(new Event('input'));}
    if (edit!=='expire') {
      assert.ok(!action,edit);
      input.value=A;
      input.dispatchEvent(new Event('input'));
    }
    await solve();
    assert.equal(requests.length,n,edit);
    assert.ok(!action,edit);
  }
});
