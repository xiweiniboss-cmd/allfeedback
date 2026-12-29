// 只在后台加载。不观察整个消息树，调用方只传入本次确实改变的内容。
const allowed = matchMedia('(prefers-reduced-motion: no-preference) and (forced-colors: none)');
const active = new Set();
const easeOut = 'cubic-bezier(.22,1,.36,1)';
// Motion spring({duration:350,bounce:.12}) 每 5% 采样。长距离移动时回弹小于 0.3%。
const spring = CSS.supports('animation-timing-function', 'linear(0,1)')
  ? 'linear(0,.0712,.2222,.3918,.5487,.6797,.7819,.8577,.9114,.9479,.9717,.9865,.9952,.9999,1.0021,1.0029,1.0029,1.0025,1.002,1.0015,1)'
  : easeOut;

function enabled() {
  return allowed.matches && !document.hidden;
}

function play(node, frames, duration, delay = 0, easing = easeOut, cleanup) {
  let animation;
  try {
    animation = node.animate(frames, { duration, delay, easing, fill: 'backwards' });
  } catch {
    // 部分内嵌浏览器提供 animate，却不支持所有关键帧。
    cleanup?.();
    return null;
  }
  active.add(animation);
  const done = () => {
    active.delete(animation);
    cleanup?.();
  };
  animation.finished.then(done, done);
  return animation;
}

function stop() {
  for (const animation of active) animation.cancel();
}
allowed.addEventListener('change', stop);
document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });

let indicator;
let values = new WeakMap();
export function reset() {
  stop();
  values = new WeakMap();
}

// 使用正在滑动的线条的位置作为下一次起点。原生选中状态和焦点立即生效。
export function tab(from, to) {
  if (!enabled() || !from || from === to) return;
  const mobile = matchMedia('(max-width: 860px)').matches;
  if (mobile && document.documentElement.dataset.skin === 'rossi') return; // 保留原书签
  const first = (indicator?.line || from).getBoundingClientRect();
  const last = to.getBoundingClientRect();
  indicator?.animation.cancel();
  if (!last.width || !first.width) return;
  const line = document.createElement('span');
  line.className = 'af-tab-line';
  line.setAttribute('aria-hidden', 'true');
  to.append(line);
  const dx = first.left - last.left;
  const animation = play(line, [
    { transform: 'translateX(' + dx + 'px) scaleX(' + first.width / last.width + ')' },
    { transform: 'translateX(0) scaleX(1)' }
  ], Math.min(350, 235 + Math.abs(dx) * .22), 0, spring, () => {
    line.remove();
    if (indicator?.line === line) indicator = null;
  });
  indicator = animation && { line, animation };
}

export function message(bubble) {
  if (!enabled()) return;
  play(bubble, [
    { opacity: .55, transform: 'translateY(6px) scale(.975)' },
    { opacity: 1, transform: 'none' }
  ], 205);
}

// 仅滚动有变化的数位。可访问文本和复制结果始终是最终值。
function roll(node, before, after) {
  const direction = parseFloat(after) >= parseFloat(before) ? 1 : -1;
  const fragment = document.createDocumentFragment();
  for (let i = after.length - 1; i >= 0; i--) {
    const old = before[before.length - after.length + i];
    if (!/\d/.test(after[i]) || old === after[i]) {
      fragment.prepend(after[i]);
      continue;
    }
    const slot = document.createElement('span');
    slot.className = 'af-slot';
    const digit = document.createElement('span');
    digit.textContent = after[i];
    const previous = document.createElement('span');
    previous.className = 'af-old';
    previous.setAttribute('aria-hidden', 'true');
    previous.dataset.value = old || '';
    slot.append(previous, digit);
    fragment.prepend(slot);
  }
  node.replaceChildren(fragment);
  for (const [i, slot] of Array.from(node.children).reverse().entries()) {
    const delay = Math.min(60, i * 15);
    const shift = direction * 100;
    play(slot.firstChild, [{ transform: 'none' }, { transform: 'translateY(' + -shift + '%)' }], 300, delay);
    play(slot.lastChild, [{ transform: 'translateY(' + shift + '%)' }, { transform: 'none' }], 300, delay,
      easeOut, () => slot.replaceWith(slot.lastChild.textContent));
  }
}

export function stats(container, dist) {
  const numbers = Array.from(container.querySelectorAll('.kpi-val'));
  const before = values.get(container) || [];
  const after = numbers.map(node => node.textContent);
  values.set(container, after);
  if (!enabled() || !container.getClientRects().length) return;
  const numeric = /^\d+(?:\.\d+)?%?$/;
  numbers.forEach((node, i) => {
    if (before[i] === after[i]) return;
    if (numeric.test(before[i]) && numeric.test(after[i])) roll(node, before[i], after[i]);
    else play(node, [{ opacity: .35, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], 230, i * 34);
  });
  const bars = Array.from(dist.querySelectorAll('.dist-bar i'));
  const last = values.get(dist) || new Map();
  const widths = new Map();
  bars.forEach((bar, i) => {
    const site = bar.closest('.dist-row').dataset.site;
    const width = parseFloat(bar.style.width);
    widths.set(site, width);
    if (i >= 12 || !width || width === last.get(site)) return;
    const ratio = (last.get(site) || 0) / width;
    play(bar, [{ transform: 'scaleX(' + ratio + ')' }, { transform: 'scaleX(1)' }],
      360, last.size ? 0 : i * 22);
  });
  values.set(dist, widths);
}

// 动画限定在数据层，坐标、虚线样式、指针热区和键盘焦点保持不动。
export function chart(box, series) {
  const key = series.join(',');
  const previous = values.get(box);
  values.set(box, key);
  if (!enabled() || previous === key || !box.getClientRects().length) return;
  const layer = box.querySelector('.chart-series');
  if (layer) play(layer, [
    { clipPath: 'inset(-12px 100% -12px -12px)' },
    { clipPath: 'inset(-12px)' }
  ], 480, 0, 'cubic-bezier(.25,.8,.24,1)');
}
