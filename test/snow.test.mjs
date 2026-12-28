import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { setImmediate } from 'node:timers/promises';

// 只替换延迟加载的模块，保留实际的启动逻辑和两个开关的事件处理。
const source = readFileSync(new URL('../public/theme.js', import.meta.url), 'utf8')
  .replace(/import\('\/snow\.js\?v=\d+'\)/, 'loadSnow()');

function page({ saved, reduced = false } = {}) {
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
  const nodes = { startup, loginForm: { append() {} }, skinPicker: picker };
  const toolbar = label();
  document.getElementById = id => nodes[id];
  document.querySelector = () => toolbar;
  const result = { loads: 0, starts: 0, stops: 0, labels, media, document };
  const gate = Promise.withResolvers();
  const localStorage = {
    getItem: key => key === 'af_snow' ? saved : null,
    setItem: (key, value) => { if (key === 'af_snow') result.saved = value; }
  };
  runInNewContext(source, {
    document, localStorage, addEventListener: events.addEventListener.bind(events),
    matchMedia: query => query.includes('reduced-motion') ? media.motion : media.contrast,
    MutationObserver: class {
      constructor(callback) { this.callback = callback; }
      observe(el) { result.ready = () => { el.hidden = true; this.callback(); }; }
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
