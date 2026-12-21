import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const code = readFileSync(new URL('../shared/media/video-save.js', import.meta.url), 'utf8');
const noon = Date.parse('2026-12-20T12:00:00+08:00');
const endpoint = text => '/api/parse?url=' + encodeURIComponent(text);
const success = (time = noon, id = 'original', ttl = 3600000) => Response.json({ok:true}, {headers:{
  'X-Jx-Server-Time': String(time), 'X-Jx-Valid-For':String(ttl), 'X-Jx-Renew':id
}});
const renew = () => Response.json({ok:true},{headers:{'X-Jx-Refreshed':'1','X-Jx-Renew':'forbidden'}});
function page(wall = noon) {
  let mono = 0, action, submitted;
  const timers = new Set(), events = new EventTarget(), requests = [], replies = [], media = [];
  const input = Object.assign(new EventTarget(), {value:'A'});
  const button = {
    after(node) { if (node.type === 'button') action = node; },
    click() { submitted = api.begin(input.value.trim()); }
  };
  const window = {File, AbortController, performance:{now:()=>mono}, addEventListener:events.addEventListener.bind(events)};
  const document = {
    addEventListener:window.addEventListener, head:{append(){}},
    getElementById:id=>({urlInput:input,parseBtn:button})[id],
    createElement:()=>({setAttribute(){},remove(){if (this === action) action = null;}})
  };
  runInNewContext(code, {
    window,document,navigator:{},location:{href:'https://local.example/'}, URL,Blob,AbortController,
    Response,TextDecoder,DOMException,Date:{now:()=>wall},
    setTimeout(fn,ms){ const timer={fn,at:wall+ms}; timers.add(timer); return timer; },
    clearTimeout(timer){ timers.delete(timer); },
    async fetch(url, init) {
      if (url === '/file') return media.shift();
      requests.push([url,init.headers['X-Jx-Renew']]);
      assert.equal(init.redirect,'error');
      return replies.shift() ?? success(wall);
    }
  });
  const api = window.JxParseFetch;
  return {
    api,requests,replies,media,input,timers,
    get action(){return action;},
    edit(text){ input.value = text; input.dispatchEvent(new Event('input')); },
    advance(delta, tick = delta){ wall += delta; mono += tick; }, // timers deliberately throttled
    wake(event){events.dispatchEvent(new Event(event));},
    click(){ action.onclick(); return submitted; },
    async parse(){
      const op = api.begin(input.value.trim());
      try {return await op.fetch(endpoint(input.value.trim()));} finally { op.finish(); }
    },
    expire(){api.download()('expired');},
    read(){return window.JxVideoSave.readVideo('/file', new AbortController().signal, ()=>{});}
  };
}

for (const next of ['B','A']) test('late response after A → B → '+next+' cannot replace current task', async()=>{
  const p = page(), delayed = Promise.withResolvers();
  p.replies.push(delayed.promise, success(noon,'fresh'));
  const old = p.parse();
  p.edit('B');
  if (next === 'A') p.edit('A');
  await p.parse();
  delayed.resolve(success(noon,'stale'));
  await old;
  assert.equal((await p.parse()).headers.get('X-Jx-Reuse'),'1');
  p.expire();
  const refresh = p.click();
  p.replies.push(renew());
  await refresh.fetch(endpoint(next));
  refresh.finish();
  assert.deepEqual(p.requests.at(-1),[endpoint(next),'fresh']);
});

for (const reason of ['expiry','edit','ABA','change without event','cancel','wrong URL','pagehide','aborted']) {
  test('verification stops without sending any parse on '+reason,async()=>{
    const p = page();
    await p.parse();
    p.expire();
    const action = p.action, op = p.click();
    action.onclick();
    assert.equal(p.api.begin('A'),null);
    if (reason==='expiry') p.advance(3600001);
    if (reason==='edit') p.edit('B');
    if (reason==='ABA') { p.edit('B'); p.edit('A'); }
    if (reason==='change without event') p.input.value='B';
    if (reason==='pagehide') p.wake('pagehide');
    if (reason==='cancel') op.finish();
    await assert.rejects(op.fetch(endpoint(reason==='wrong URL'?'B':'A'),{
      signal:reason==='aborted'?AbortSignal.abort():undefined
    }));
    op.finish();
    assert.equal(p.requests.length,1);
    if (['cancel','wrong URL','aborted'].includes(reason)) {
      assert.ok(p.action && !p.action.disabled);
    } else assert.ok(!p.action);
  });
}

test('only explicit unconsumed gate allows manual retry, never replay or successor', async()=>{
  const p = page();
  await p.parse();
  p.expire();
  const first = p.click();
  p.replies.push(Response.json({error:'verify'},{status:403,headers:{'Content-Type':'application/json','X-Jx-Renew-State':'unconsumed'}}));
  await first.fetch(endpoint('A'));
  first.finish();
  assert.equal(p.requests.length,2);
  const retry = p.click();
  p.replies.push(renew());
  const sent = retry.fetch(endpoint('A'));
  await assert.rejects(retry.fetch(endpoint('A')));
  await sent;
  retry.finish();
  p.expire();
  assert.ok(!p.action);
  assert.deepEqual(p.requests.map(x=>x[1]),[undefined,'original','original']);
});

for (const failure of [403,409,429,502,'lost','timeout']) test('no retry or downgrade after '+failure,async()=>{
  const p = page();
  await p.parse();
  p.expire();
  const action = p.action, op = p.click();
  if (typeof failure === 'number') {
    p.replies.push(Response.json({error:'denied'},{status:failure}));
    await op.fetch(endpoint('A'));
  } else {
    p.replies.push(Promise.reject(new Error(failure)));
    await assert.rejects(op.fetch(endpoint('A')));
  }
  op.finish();
  action.onclick();
  p.expire();
  assert.ok(!p.action);
  assert.equal(p.requests.length,2);
  await p.parse(); // a separate normal click
  assert.deepEqual(p.requests.map(x=>x[1]),[undefined,'original',undefined]);
});

test('ordinary parse never inherits an offered renewal',async()=>{
  const p = page();
  await p.parse();
  p.expire();
  await p.parse();
  assert.deepEqual(p.requests.map(x=>x[1]),[undefined,undefined]);
});

test('Beijing midnight, stale server day, missing server time and total transit time',async()=>{
  const late = noon + 43200000 - 8000;
  for (const [start,response,delay] of [
    [late,success(late),8500], [late+10000,success(late),0],
    [noon,success(noon,'test',8000),7000],
    [noon,Response.json({ok:true},{headers:{'X-Jx-Renew':'test','X-Jx-Valid-For':'80000'}}),0]
  ]) {
    const p = page(start);
    p.replies.push(response);
    const task = p.parse();
    p.advance(delay);
    await task;
    p.expire();
    assert.ok(!p.action);
  }
});

test('visibility, pageshow and focus revalidate even with suspended timers and corrected clocks', async()=>{
  for (const [event,wall,mono] of [['pageshow',3600001,0],['focus',-10,100],['visibilitychange',500,3600001]]) {
    const p = page();
    await p.parse();
    p.expire();
    assert.ok(p.action);
    p.advance(wall,mono);
    p.wake(event);
    assert.ok(!p.action);
  }
});

for (const status of [403,200]) test('late download '+status+' cannot change B recovery or cache', async()=>{
  const p = page(), delayed = Promise.withResolvers();
  await p.parse();
  p.media.push(delayed.promise);
  const old = p.read();
  p.edit('B');
  await p.parse();
  if (status === 200) p.expire();
  const before = p.action;
  delayed.resolve(new Response(new Uint8Array(2048),{status,headers:{'Content-Type':'video/mp4'}}));
  if (status === 200) assert.equal((await old).size,2048);
  else await assert.rejects(old,/expired/);
  assert.equal(p.action,before);
  if (status === 403) {
    assert.equal((await p.parse()).headers.get('X-Jx-Reuse'),'1');
    p.media.push(new Response(null,{status:410}));
    await assert.rejects(p.read(),/expired/);
  }
  assert.ok(p.action);
});

test('unconsumed marker with a lost body or an expired ticket does not re-enable retry', async()=>{
  for (const truncated of [true,false]) {
    const p = page();
    await p.parse();
    p.expire();
    const op = p.click();
    p.replies.push(new Response(truncated?'{"error":':'{"error":"denied"}',{
      status:403,headers:{'Content-Type':'application/json','X-Jx-Renew-State':'unconsumed'}
    }));
    const pending = op.fetch(endpoint('A'));
    if (!truncated) p.advance(3600001);
    await pending;
    op.finish();
    assert.ok(!p.action);
  }
});
