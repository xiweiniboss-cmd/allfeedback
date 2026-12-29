import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');

// 复用后台实际的站点渲染和事件处理，模拟轮询依次返回的摘要。
function dashboard() {
  const nodes = new Map();
  const document = { addEventListener() {}, createElement: element, createElementNS: element,
    getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, element());
      return nodes.get(id);
    }
  };
  function element() {
    const attrs = new Map();
    return {
      children: [], events: {},
      addEventListener(name, fn) { this.events[name] = fn; },
      appendChild(node) { this.children.push(node); },
      prepend(node) { this.children.unshift(node); },
      replaceChildren(...nodes) { this.children = nodes; },
      set textContent(s) { this.children = []; this.text = s; },
      get textContent() { return this.text ?? ''; },
      setAttribute(k, v) { attrs.set(k, v); },
      getAttribute(k) { return attrs.get(k); },
      focus() { document.activeElement = this; },
      querySelectorAll(q) { return this.children.filter(x => '.' + x.className === q); },
      querySelector(q) {
        if (q === '.nav-item:focus') return this.children.find(x => x === document.activeElement);
        if (q === '[aria-current=true]') return this.children.find(x => x.getAttribute('aria-current') === 'true');
        return this.querySelectorAll(q)[0];
      }
    };
  }
  const ui = runInNewContext(source.replace('export function', 'function')
    .replace('return enterDashboard;', 'return { state, renderChatNav, renderPfNav, renderPlNav };')
    + '\ninitDashboard()', { document, window: element(), matchMedia: element });
  const get = document.getElementById;
  const nav = get('siteNav');
  const site = key => nav.querySelectorAll('.nav-item').find(b => b.getAttribute('data-site') === key);
  return { ...ui, document, nav, get, site };
}

const dy = { site: 'douyin', total: 143, unread: 107 };
const yt = { site: 'youtube', total: 7 };

test('站点未读角标截短时保留准确读屏数字，总数和当前筛选不受影响', () => {
  const { renderChatNav, site, get, nav } = dashboard();
  renderChatNav({ total: 150, unread: 107, sites: [dy, yt] });
  assert.equal(site('').querySelector('.site-icon').querySelector('.badge').textContent, '99+');
  assert.equal(site('').querySelector('.count').textContent, '150');
  assert.match(site('').getAttribute('aria-label'), /107 条未读消息/);
  site('douyin').events.click();
  assert.equal(get('phoneSiteName').textContent, '抖音');
  assert.equal(get('phoneSites').getAttribute('data-site'), 'douyin');
  assert.equal(site('').getAttribute('aria-current'), 'false');
  assert.equal(nav.querySelector('[aria-current=true]'), site('douyin'));
  renderChatNav({ total: 7, sites: [yt] });
  assert.equal(site('douyin').getAttribute('aria-current'), 'true');
  assert.equal(site('douyin').querySelector('.count').textContent, '0');
});

test('方向键移动焦点不改变筛选，未读排序改变后焦点仍在同一站点', () => {
  const { renderChatNav, site, document, nav } = dashboard();
  renderChatNav({ sites: [dy, yt] });
  nav.events.keydown.call(nav, { target: site(''), key: 'ArrowDown', preventDefault() {} });
  assert.equal(document.activeElement, site('douyin'));
  renderChatNav({ sites: [yt, dy] });
  assert.equal(document.activeElement, site('douyin'));
  assert.equal(site('').getAttribute('aria-current'), 'true');
});

test('切页时清除旧站点，解析失败按 30 天计数，解析记录和黑名单不带旧数量', () => {
  const { renderChatNav, renderPfNav, renderPlNav, state, site, nav } = dashboard();
  renderChatNav({ sites: [{ site: 'ins', total: 13 }] });
  state.view = 'pf';
  renderPfNav();
  assert.equal(site('ins'), undefined);
  assert.equal(site('').querySelector('.count'), undefined);
  renderPfNav({ sites: [{ site: 'douyin', n30: 21 }, { site: 'youtube', n30: 9 }] });
  assert.equal(site('').querySelector('.count').textContent, '30');
  state.view = 'pl';
  renderPlNav();
  assert.equal(site('douyin').querySelector('.count'), undefined);
  state.view = 'bl';
  renderPlNav();
  assert.equal(nav.querySelectorAll('.nav-item').length, 0);
});
