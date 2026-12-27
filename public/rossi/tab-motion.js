// 只在点击时把 portraits.svg 第一排的一枚图标拆成可动图层。
// 坐标和旋转中心沿用原图的 128 × 128 网格，时间单位为毫秒。
const poses = {
  chat: ['talk', 0, talk],
  pf: ['failure', 128, failure],
  pl: ['notes', 256, notes],
  bl: ['guard', 384, guard],
};

function node(name, attrs = {}) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [attr, value] of Object.entries(attrs)) el.setAttribute(attr, value);
  return el;
}

// 在原有变换外再套一层，保留每张脸、每件道具的初始姿态。
function layer(...parts) {
  const group = node('g');
  parts[0].before(group);
  group.append(...parts);
  return group;
}

function expression(head, id) {
  const face = head.ownerSVGElement.querySelector('#' + id).cloneNode(true);
  face.removeAttribute('id');
  head.querySelector('use[href="#' + id + '"]').replaceWith(face);
  return face;
}

function move(part, origin, frames) {
  const duration = frames[frames.length - 1][0];
  return part.animate(frames.map(([time, transform = 'none', opacity = 1]) => ({
    offset: time / duration, transformOrigin: origin, transform, opacity,
    easing: 'cubic-bezier(.38,0,.28,1)',
  })), { duration, fill: 'both' });
}

function twinkle(star, origin) {
  move(layer(star), origin, [
    [0], [110, 'scale(.55) rotate(-20deg)'],
    [310, 'scale(1.55) rotate(28deg)'], [515, 'scale(.8) rotate(-9deg)'],
    [690, 'scale(1.2) rotate(8deg)'], [860],
  ]);
}

function talk(pose) {
  const [, head, bubble, star] = pose.children;
  const face = expression(head, 'wink');
  move(layer(face.firstElementChild), '46px 84px', [
    [0], [185], [245, 'scaleY(.1)'], [325], [425],
  ]);
  // 原气泡的三个点共用一条路径，播放时让它们依次跳起。
  bubble.lastElementChild.remove();
  [15, 25, 35].forEach((x, i) => {
    const dot = node('circle', { cx: x, cy: 20, r: 3.25, fill: '#201820', stroke: 'none' });
    bubble.append(dot);
    const start = 220 + i * 110;
    move(dot, '0 0', [[0], [start], [start + 100, 'translateY(-7px)'], [start + 230]]);
  });
  move(layer(bubble), '99px 100px', [
    [0], [90, 'translateY(3px) scale(.8)'],
    [265, 'translate(6px,-18px) rotate(10deg) scale(1.26)'],
    [465, 'translate(4px,-12px) rotate(3deg) scale(1.17)'],
    [640, 'translate(5px,-15px) rotate(6deg) scale(1.21)'], [880],
  ]);
  twinkle(star, '14px 20px');
  return move(layer(head), '62px 104px', [
    [0], [100, 'scale(1.03,.94)'], [265, 'translateY(-9px) rotate(-9deg)'],
    [458, 'rotate(5deg)'], [660, 'translateY(-4px) rotate(-4deg)'], [920],
  ]);
}

function failure(pose) {
  const [bust, head, rays, lines, warning] = pose.children;
  const face = expression(head, 'shock');
  move(face.lastElementChild, '103px 55px', [
    [0], [170, 'translateY(-6px) scale(1.2)'], [460, 'translateY(17px) scale(1.15)'],
    [590, 'translateY(25px) scale(.75)', 0], [620, 'scale(.4)', 0], [810],
  ]);
  move(layer(rays, lines), '24px 27px', [
    [0], [85, 'scale(.4)'], [205, 'translate(-5px,-4px) scale(1.43)'],
    [380, 'scale(.75)'], [515, 'scale(1.24)'], [780],
  ]);
  move(layer(warning), '28px 102px', [
    [0], [85, 'scale(.86)'], [220, 'translate(-5px,-21px) rotate(-16deg) scale(1.2)'],
    [355, 'translate(-1px,-10px) rotate(16deg) scale(1.12)'],
    [505, 'translate(-3px,-14px) rotate(-10deg) scale(1.16)'],
    [655, 'rotate(8deg)'], [825],
  ]);
  move(layer(bust), '64px 124px', [
    [0], [85, 'scaleY(.86)'], [195, 'translateY(-8px) scaleY(1.25)'], [325, 'translateY(-3px)'], [440],
  ]);
  return move(layer(head), '64px 104px', [
    [0], [85, 'scale(1.04,.93)'], [195, 'translateY(-15px) rotate(8deg) scale(.96,1.04)'],
    [320, 'translateY(-6px) rotate(-10deg)'], [440, 'rotate(7deg) scale(1.03,.96)'],
    [565, 'translateY(-4px) rotate(-5deg)'], [705, 'rotate(2deg)'], [850],
  ]);
}

function notes(pose) {
  const [head, book, star] = pose.children;
  const eyes = head.querySelectorAll('use[href="#eye"]');
  move(layer(...eyes), '64px 84px', [
    [0], [155, 'translateX(3px) scaleY(.8)'], [355, 'translateX(1px) scaleY(.9)'],
    [450, 'scaleY(.12)'], [535, 'translateX(-3px)'], [790, 'translateX(-1px)'], [935],
  ]);
  // 纸张绕书脊翻转，翻到侧面时收窄、抬起纸角，手和封面留在原位。
  const leaf = node('g');
  leaf.append(
    node('path', { d: 'M64 93Q77 85 93 86V114Q78 112 64 119Z', fill: '#fff7d8', 'stroke-width': 2.3 }),
    node('path', { d: 'M71 96L86 92M71 103L84 100', stroke: '#b86b3b', 'stroke-width': 2.5 })
  );
  book.lastElementChild.before(leaf);
  move(leaf, '64px 118px', [
    [0, 'skewY(0deg) scale(1,1)', 0], [165, 'skewY(0deg) scale(1,1)', 0],
    [260, 'skewY(-15deg) scale(.98,1.09)'],
    [390, 'skewY(-42deg) scale(.64,1.32)'],
    [480, 'skewY(-53deg) scale(.18,1.73)'], [545, 'skewY(53deg) scale(-.18,1.73)'],
    [635, 'skewY(42deg) scale(-.64,1.32)'],
    [770, 'skewY(0deg) scale(-1,1)'], [850, 'skewY(0deg) scale(-1,1)', 0],
  ]);
  move(layer(book), '64px 115px', [
    [0], [215, 'translateY(-5px) rotate(-6deg) scale(1.05)'],
    [465, 'translateY(-7px) scale(1.09)'], [715, 'translateY(-3px) rotate(5deg) scale(1.04)'], [945],
  ]);
  twinkle(star, '113px 30px');
  return move(layer(head), '64px 105px', [
    [0], [240, 'translateY(-4px) rotate(6deg)'], [490, 'translateY(-7px) rotate(-3deg)'],
    [730, 'rotate(-6deg) scale(1.02,.95)'], [995],
  ]);
}

function guard(pose) {
  const [, head, shield] = pose.children;
  const sleeve = node('path', {
    d: 'M47 111Q32 104 27 93L10 101Q20 124 41 122Z', fill: '#df3c31',
  });
  const hand = node('g');
  hand.append(
    node('path', { d: 'M25 103H33V136H25Z', fill: '#ffc86a', 'stroke-width': 2.3 }),
    node('path', { d: 'M18 125Q20 118 27 120L33 119Q40 119 40 127Q40 134 33 134H24Q17 134 18 125Z', fill: '#fffaf0' }),
    node('path', { d: 'M33 124L38 123M33 129H38', stroke: '#c08568', 'stroke-width': 1.8 }),
  );
  shield.before(sleeve, hand);
  move(sleeve, '43px 117px', [
    [0, 'scale(.2)', 0], [90, 'scale(.3)', 0], [210, 'scale(1)'],
    [985, 'scale(1)'], [1090, 'scale(.25)', 0],
  ]);
  move(hand, '29px 112px', [
    [0, 'scaleY(0)', 0], [95, 'scaleY(0)', 0], [210, 'scaleY(1)'],
    [985, 'scaleY(1)'], [1090, 'scaleY(0)', 0],
  ]);
  move(layer(head.lastElementChild), '98px 40px', [
    [0], [255, 'scale(1.55)'], [455, 'scale(.85)'], [635, 'scale(1.55)'], [890],
  ]);
  move(layer(head), '64px 105px', [
    [0], [95, 'scale(1.04,.93)'], [195, 'translate(8px,-5px) rotate(6deg)'],
    [315, 'translate(2px,-2px) rotate(-4deg)'], [465, 'translate(10px,-5px) rotate(8deg)'],
    [670, 'translate(2px,-2px) rotate(-4deg)'], [825, 'translate(10px,-5px) rotate(8deg)'],
    [1020, 'translate(3px,1px) rotate(-2deg)'], [1160],
  ]);
  // 握柄是支点。举牌、左右各两次、收回原位。
  const sign = layer(hand, shield);
  move(layer(shield), '29px 100px', [
    [0], [100], [240, 'translateY(-14px) rotate(9deg)'], [930, 'translateY(-14px) rotate(9deg)'], [1085],
  ]);
  return move(sign, '29px 135px', [
    [0], [85, 'translateY(2px) scale(.96)'],
    [205, 'translate(-10px,-31px) rotate(6deg) scale(1.14)'],
    [310, 'translate(-11px,-31px) rotate(-19deg) scale(1.18)'],
    [485, 'translate(-11px,-32px) rotate(19deg) scale(1.18)'],
    [665, 'translate(-11px,-31px) rotate(-19deg) scale(1.18)'],
    [845, 'translate(-11px,-32px) rotate(19deg) scale(1.18)'],
    [965, 'translate(-10px,-27px) rotate(5deg) scale(1.12)'],
    [1090, 'translateY(2px) rotate(-2deg) scale(.96)'], [1160],
  ]);
}

export async function prepareTabs() {
  if (!Element.prototype.animate || !Element.prototype.getAnimations) return () => {};
  // WebKit 对外部 <use> 内的渐变支持不一致，直接复用静态图的本地缓存和定义。
  const response = await fetch(new URL('portraits.svg', import.meta.url), {
    cache: 'force-cache', mode: 'same-origin',
  });
  if (!response.ok) throw new Error('无法加载洛茜图标');
  const sprite = new DOMParser().parseFromString(await response.text(), 'image/svg+xml');
  const defs = sprite.querySelector('defs');
  if (sprite.documentElement.localName !== 'svg' || !defs || Object.values(poses).some(([id]) => !sprite.getElementById(id))) {
    throw new Error('洛茜图标缺少动画图层');
  }
  let active;
  function stop() {
    if (!active) return;
    active.getAnimations({ subtree: true }).forEach(animation => animation.cancel());
    active.remove();
    active = null;
  }
  return function play(button) {
    stop();
    if (!button) return;
    const [id, x, animate] = poses[button.dataset.v];
    const svg = document.importNode(sprite.documentElement, false);
    svg.setAttribute('viewBox', x + ' 0 128 128');
    svg.setAttribute('class', 'tab-motion');
    svg.setAttribute('aria-hidden', 'true');
    const pose = document.importNode(sprite.getElementById(id), true);
    svg.append(document.importNode(defs, true), pose);
    const last = animate(pose);
    active = svg;
    button.prepend(svg);
    last.onfinish = () => { if (active === svg) stop(); };
  };
}
