import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { setImmediate } from 'node:timers/promises';

// 只替换延迟加载的模块，保留实际的启动逻辑和两个开关的事件处理。
const source = readFileSync(new URL('../public/theme.js', import.meta.url), 'utf8')
  .replace(/import\('\/snow\.js\?v=\d+'\)/, 'loadSnow()');

function page({ saved, reduced = false, cover } = {}) {
  const events = new EventTarget();
  const media = { motion: new EventTarget(), contrast: new EventTarget() };
  media.motion.matches = reduced;
  const document = Object.assign(new EventTarget(), { documentElement: { dataset: {}, removeAttribute() {} } });
  const labels = [];
  function label() {
    const input = new EventTarget();
    const node = { cloneNode: label, querySelector: () => input, addEventListener: input.addEventListener.bind(input) };
    labels.push(node);
    return node;
  }
  const startup = { hidden: false };
  const picker = Object.assign(new EventTarget(), { querySelector: () => ({}) });
  const login = { hidden: false };
  const nodes = { startup, login, loginCover: cover, loginForm: { append() {} }, skinPicker: picker };
  const toolbar = label();
  document.getElementById = id => nodes[id];
  document.querySelector = () => toolbar;
  const result = { loads: 0, starts: 0, stops: 0, labels, media, document, login };
  const gate = Promise.withResolvers();
  const localStorage = {
    getItem: key => key === 'af_snow' ? saved : null,
    setItem: (key, value) => { if (key === 'af_snow') result.saved = value; }
  };
  runInNewContext(source, {
    document, localStorage, addEventListener: events.addEventListener.bind(events),
    setTimeout(fn, ms) { if (ms === 2500) result.expire = fn; return ms; },
    clearTimeout(id) { if (id === 2500) result.expire = null; },
    matchMedia: query => query.includes('reduced-motion') ? media.motion : media.contrast,
    MutationObserver: class {
      constructor(callback) { this.callback = callback; }
      observe(el) { result.ready = (hidden = true) => { el.hidden = hidden; this.callback(); }; }
      disconnect() {}
    },
    loadSnow() { result.loads++; return gate.promise; }
  });
  document.dispatchEvent(new Event('DOMContentLoaded'));
  return Object.assign(result, {
    loaded() { gate.resolve({ startSnow() { result.starts++; return () => result.stops++; } }); },
    toggle(index, checked) {
      const el = labels[index].querySelector();
      el.checked = checked;
      el.dispatchEvent(new Event('change'));
    },
    storage(value) { events.dispatchEvent(Object.assign(new Event('storage'), { key: 'af_snow', newValue: value })); },
    checked() { return labels.map(el => el.querySelector().checked); }
  });
}

test('下雪等待登录检查，下载期间关闭不会在响应到达时重新启动', async () => {
  const p = page();
  assert.equal(p.loads, 0);
  p.ready();
  assert.equal(p.loads, 1);
  p.toggle(1, false);
  p.loaded();
  await setImmediate();
  assert.equal(p.starts, 0);
  assert.equal(p.saved, 'off');
  assert.deepEqual(p.checked(), [false, false]);
  p.toggle(0, true);
  await setImmediate();
  assert.equal(p.starts, 1);
  assert.equal(p.saved, 'on');
  assert.deepEqual(p.checked(), [true, true]);
  p.storage('off');
  assert.equal(p.stops, 1);
  assert.deepEqual(p.checked(), [false, false]);
});

function loadingCover() {
  return Object.assign(new EventTarget(), { src: '/rossi/airmail-cover.webp', complete: false });
}

test('自动飘雪等待封面，图片成功、失败或超时都只加载一次', async () => {
  for (const event of ['load', 'error', 'timeout']) {
    const cover = loadingCover();
    const p = page({ cover });
    p.ready();
    const timer = p.expire;
    p.document.dispatchEvent(new Event('visibilitychange'));
    assert.equal(p.loads, 0);
    assert.equal(p.expire, timer);
    if (event === 'timeout') timer();
    else cover.dispatchEvent(new Event(event));
    assert.equal(p.expire, null);
    assert.equal(p.loads, 1);
    p.loaded();
    await setImmediate();
    cover.dispatchEvent(new Event('load'));
    assert.equal(p.starts, 1);
    assert.equal(p.loads, 1);
  }
});

test('等待封面时关闭特效不会自行打开，手动开启不等封面', async () => {
  for (const on of [true, false]) {
    const cover = loadingCover();
    const p = page({ cover });
    p.ready();
    p.toggle(1, false);
    if (on) p.toggle(1, true);
    assert.equal(p.loads, Number(on));
    cover.dispatchEvent(new Event('load'));
    p.loaded();
    await setImmediate();
    assert.equal(p.starts, Number(on));
    assert.equal(p.loads, Number(on));
  }
});

test('缓存命中和没有封面的页面直接启动，登录切换时不遗漏或重复启动', async () => {
  for (const cover of [{ complete: true, src: '/cached' }, { src: '' }]) {
    const p = page({ cover });
    p.ready();
    assert.equal(p.loads, 1);
  }
  const cover = loadingCover();
  const p = page({ cover });
  p.ready();
  p.login.hidden = true;
  p.ready(false);
  cover.dispatchEvent(new Event('load'));
  assert.equal(p.loads, 0);
  p.ready();
  p.loaded();
  await setImmediate();
  assert.equal(p.starts, 1);
});

test('关闭、减少动态效果和隐藏页面均不下载雪花，恢复后只启动一次', async () => {
  for (const settings of [{ saved: 'off' }, { reduced: true }]) {
    const p = page(settings);
    p.ready();
    assert.equal(p.loads, 0);
    p.document.hidden = true;
    p.storage('on');
    assert.equal(p.loads, 0);
    p.loaded();
    p.document.hidden = false;
    p.document.dispatchEvent(new Event('visibilitychange'));
    p.storage('on');
    await setImmediate();
    assert.equal(p.loads, 1);
    assert.equal(p.starts, 1);
    p.media.contrast.matches = true;
    p.media.contrast.dispatchEvent(new Event('change'));
    assert.equal(p.stops, 1);
    assert.ok(p.labels.every(label => label.hidden));
  }
});

const snow = readFileSync(new URL('../public/snow.js', import.meta.url), 'utf8')
  .replace('export function startSnow', 'function startSnow');

// 手动推进帧和计时器，验证交互期间确实没有绘制，避免依赖测试机帧率。
function animation() {
  const frames = new Map(), timers = new Map();
  const win = new EventTarget(), document = new EventTarget();
  const overlay = new EventTarget(), reply = new EventTarget(), compact = new EventTarget();
  const result = { document, reply, compact, frames, timers, draws: 0, reads: 0 };
  let id = 0;
  const noop = () => {};
  const context = {
    scale: noop, setTransform: noop, translate: noop, rotate: noop, save: noop, restore: noop,
    moveTo: noop, lineTo: noop, arc: noop, fill: noop, stroke: noop, drawImage: noop,
    clearRect() { result.draws++; }
  };
  Object.assign(document, {
    body: { append(el) { result.canvas = el; } },
    createElement: () => ({ style: {}, clientWidth: 1440, clientHeight: 900, getContext: () => context,
      setAttribute: noop, remove() { result.removed = true; } }),
    querySelectorAll: q => q.includes('.modal') ? [overlay] : [],
    querySelector: q => q === '.topbar' ? { getBoundingClientRect() { result.reads++; return { bottom: 100 }; } } : overlay.open,
    getElementById: key => key === 'chatInput' ? reply : new EventTarget()
  });
  result.stop = runInNewContext(snow + '\nstartSnow()', {
    window: win, document, AbortController, devicePixelRatio: 3,
    addEventListener: win.addEventListener.bind(win), matchMedia: () => compact,
    requestAnimationFrame(fn) { frames.set(++id, fn); return id; },
    cancelAnimationFrame(key) { frames.delete(key); },
    setTimeout(fn) { timers.set(++id, fn); return id; },
    clearTimeout(key) { timers.delete(key); },
    ResizeObserver: class { observe() {} disconnect() {} },
    MutationObserver: class {
      constructor(callback) { this.callback = callback; }
      observe(el) { if (el === overlay) result.toggle = open => { overlay.open = open; this.callback(); }; }
      disconnect() {}
    }
  });
  result.advance = (callbacks, now = 50) => {
    for (const [key, fn] of [...callbacks]) { callbacks.delete(key); fn(now); }
  };
  return result;
}

test('首屏忙时最多让出四帧，连续输入结束后才重新测量和绘制', () => {
  const a = animation();
  for (const time of [100, 200, 300, 400]) a.advance(a.frames, time);
  assert.equal(a.reads + a.draws, 0);
  a.advance(a.frames, 500);
  assert.equal(a.draws, 1);
  a.document.matches = () => true;
  for (let i = 0; i < 10; i++) a.document.dispatchEvent(new Event('input'));
  assert.equal(a.frames.size, 0);
  assert.equal(a.timers.size, 1);
  assert.equal(a.reads, 1);
  a.advance(a.timers);
  a.advance(a.frames, 1200);
  assert.equal(a.draws, 2);
  assert.equal(a.reads, 2);
  a.stop();
});

test('大屏飘雪限制画布大小，滚动期间不绘制，关闭后没有延迟重启', () => {
  const a = animation();
  a.advance(a.frames);
  a.advance(a.frames, 85);
  assert.ok(a.canvas.width * a.canvas.height <= 802000);
  assert.equal(a.draws, 1);
  for (let i = 0; i < 20; i++) a.document.dispatchEvent(new Event('scroll'));
  assert.equal(a.frames.size, 0);
  assert.equal(a.timers.size, 1);
  assert.equal(a.reads, 1);
  a.advance(a.timers);
  a.advance(a.frames, 300);
  assert.equal(a.draws, 2);
  a.document.dispatchEvent(new Event('scroll'));
  a.stop();
  assert.ok(a.removed);
  assert.equal(a.timers.size + a.frames.size, 0);
});

test('弹窗、手机输入与页面隐藏交叠时，最后一个遮挡消失才恢复一条动画循环', () => {
  const a = animation();
  a.advance(a.frames);
  a.advance(a.frames, 85);
  a.toggle(true);
  assert.equal(a.frames.size, 0);
  a.document.hidden = true;
  a.document.dispatchEvent(new Event('visibilitychange'));
  a.toggle(false);
  assert.equal(a.frames.size, 0);
  a.compact.matches = true;
  a.document.activeElement = a.reply;
  a.document.hidden = false;
  a.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(a.frames.size, 0);
  a.document.activeElement = null;
  a.reply.dispatchEvent(new Event('blur'));
  a.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(a.frames.size, 1);
  a.advance(a.frames, 1000);
  assert.equal(a.draws, 2);
  a.stop();
});
