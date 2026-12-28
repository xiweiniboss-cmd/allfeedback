// 沿用解析站 shared/frontend/snow.js 的六枝雪晶、风场和扫雪手感。
// 后台只在固定的标题和控件上沿积雪，消息和输入内容不参与测量。
const random = (min, max) => min + Math.random() * (max - min);
const step = 2; // 每隔两个 CSS 像素采样一次雪厚

function sprite(crystal) {
  const image = document.createElement('canvas');
  image.width = image.height = 64;
  const g = image.getContext('2d');
  g.translate(32, 32);
  g.shadowColor = '#307fc1';
  g.shadowBlur = 7;
  g.fillStyle = g.strokeStyle = '#fff';
  if (crystal) {
    g.lineWidth = 4;
    g.lineCap = 'round';
    for (let arm = 0; arm < 6; arm++) {
      g.moveTo(0, 0); g.lineTo(0, 24);
      g.moveTo(-6, 18); g.lineTo(0, 12); g.lineTo(6, 18);
      g.rotate(Math.PI / 3);
    }
    g.stroke();
  } else {
    g.arc(0, 0, 18, 0, Math.PI * 2);
    g.fill();
    g.lineWidth = 2.5;
    g.strokeStyle = '#9fcef899';
    g.stroke();
  }
  return image;
}

function deposit(bank, center, size) {
  const radius = Math.ceil(size * (bank.glyph ? .6 : 1.1));
  const { depth, peaks } = bank;
  const end = Math.min(depth.length - 1, center + radius);
  for (let i = Math.max(0, center - radius); i <= end; i++) {
    const amount = Math.sqrt(1 - ((i - center) / radius) ** 2);
    depth[i] = Math.min(peaks[i], depth[i] + size * .42 * amount);
  }
  bank.dirty = true;
}

// 每条积雪紧贴自己的容器。滚动时由浏览器带着走，只在落雪、扫雪时重绘。
function makeBank(width, cap, glyph, ratio) {
  const strip = document.createElement('canvas');
  strip.className = 'snow-drift';
  strip.setAttribute('aria-hidden', 'true');
  strip.width = Math.ceil((width + 4) * ratio);
  strip.height = Math.ceil((cap + 5) * ratio);
  strip.style.width = (width + 4) + 'px';
  strip.style.height = (cap + 5) + 'px';
  const g = strip.getContext('2d');
  g.scale(ratio, ratio);
  g.translate(2, cap + 2);
  const n = Math.ceil(width / step);
  const depth = new Float32Array(n);
  const phase = random(0, Math.PI * 2);
  const peaks = depth.map((_, i) => {
    const peak = cap * (.68 + .2 * Math.sin(i * .17 + phase) + .12 * Math.cos(i * .47));
    if (!glyph) return peak;
    // 每个汉字的两侧自然收细，积满后仍能看出字间距。
    const x = (i * step + 2) % glyph;
    return peak * Math.max(0, Math.min(1, (Math.min(x, glyph - x) - 1) / 4));
  });
  const bank = { strip, g, width, cap, glyph, depth, peaks, ratio };
  // 留一点初雪，随后逐渐堆高。
  for (let i = random(0, 12); i < n; i += random(8, 37)) {
    deposit(bank, Math.floor(i), random(3, 6));
  }
  return bank;
}

function paintBank(bank) {
  const { g, depth, cap, width } = bank;
  g.clearRect(-2, -cap - 2, width + 4, cap + 5);
  g.beginPath();
  for (let i = 0; i < depth.length; i++) {
    if (depth[i] < .3) continue;
    g.moveTo(i * step - 1, .5);
    g.quadraticCurveTo(i * step - 2, -depth[i], i * step, -depth[i]);
    while (depth[i + 1] >= .3) {
      g.quadraticCurveTo(i * step, -depth[i], (i + .5) * step, -(depth[i] + depth[i + 1]) / 2);
      i++;
    }
    g.quadraticCurveTo(i * step + 2, -depth[i], i * step + 1, .5);
    g.closePath();
  }
  const frost = g.createLinearGradient(0, -cap, 0, 1);
  frost.addColorStop(0, '#fff');
  frost.addColorStop(.6, '#f6fcff');
  frost.addColorStop(1, '#b4ddfb');
  g.lineWidth = 1.3;
  g.strokeStyle = '#76b2dfcc';
  g.stroke();
  g.fillStyle = frost;
  g.fill();
  bank.dirty = false;
}

export function startSnow() {
  const sky = document.createElement('canvas');
  sky.id = 'page-snow';
  sky.setAttribute('aria-hidden', 'true');
  const ctx = sky.getContext('2d', { desynchronized: true });
  if (!ctx) throw new Error('Canvas unavailable');
  const grain = sprite(false), star = sprite(true);
  const surfaces = document.querySelectorAll('.login-card h1,#pageTitle,#loginKey,#balance,#chatQ,#chatInput,#blValue');
  const protectedAreas = document.querySelectorAll('#loginTsWrap,#loginErr,#loginKey,#loginBtn,#balance,#chatQ,#chatInput,#blValue,#blNote');
  const title = document.getElementById('pageTitle');
  const login = document.getElementById('loginForm');
  const bar = document.querySelector('.topbar');
  const flakes = [], thrown = [];
  let width, height, ratio, banks = new Map(), clearAreas = [];
  let headerBottom, form, frame = 0, last = 0, time = 0, dirty = true;
  let trail, pendingSweep, timer = 0, away = false;

  function flake(initial) {
    const near = Math.random();
    return {
      x: random(0, width), y: initial ? random(-10, height) : -12,
      size: 3.3 + near * 6, speed: random(31, 51) + near * 62,
      phase: random(0, Math.PI * 2), crystal: near > .61 && Math.random() < .43,
      alpha: .45 + near * .53
    };
  }

  function measure() {
    dirty = false;
    const w = sky.clientWidth, h = sky.clientHeight;
    if (!w || !h) return;

    // 只在布局变化或滚动结束时读取视口坐标。先统一读完，再更新画布和积雪位置。
    const rects = new Map();
    function box(el) {
      if (!rects.has(el)) rects.set(el, el.getBoundingClientRect());
      return rects.get(el);
    }
    const placements = [];
    function place(key, host, x, y, length, cap, glyph = 0) {
      const span = Math.floor(length);
      if (span < 6) return;
      const origin = box(host);
      placements.push({ key, host, x, y, span, cap, glyph,
        left: x - origin.left - host.clientLeft - 2, top: y - origin.top - host.clientTop - cap - 2 });
    }
    headerBottom = box(bar).bottom;
    form = null;
    for (const el of surfaces) {
      const rect = box(el);
      if (!rect.width || !rect.height || el.closest('dialog')) continue;
      const host = el.closest('.topbar,.login-card,.chat-search,.chat-compose-row,.bl-row');
      if (el.tagName === 'H1') {
        // 末尾的文字是标题本身，前面的站点标签可能换行或在手机上隐藏。
        const text = el.lastChild;
        if (text?.nodeType !== Node.TEXT_NODE) continue;
        const style = getComputedStyle(el);
        const size = parseFloat(style.fontSize);
        const glyph = size + (parseFloat(style.letterSpacing) || 0);
        const range = document.createRange();
        range.selectNodeContents(text);
        let line = 0;
        for (const r of range.getClientRects()) {
          const y = r.top + (r.height - size) / 2 + size * .07;
          place(el.id + ':' + line++, host, r.left + 2, y, r.width - 5, Math.round(size * .18), glyph);
        }
        if (host === login) {
          form = box(login);
          headerBottom = rect.top - 48;
        }
      } else {
        place(el, host, rect.left + 13, rect.top, rect.width - 26, 7);
      }
    }
    clearAreas = Array.from(protectedAreas).filter(el => !el.closest('dialog'))
      .map(box).filter(r => r.width && r.height);

    // 飘雪每帧更新，限制总像素；窄条积雪按需重绘，保留高分屏细节。
    const scale = Math.min(1, devicePixelRatio, Math.sqrt(800000 / (w * h)));
    if (w !== width || h !== height || scale !== ratio) {
      width = w; height = h; ratio = scale;
      sky.width = Math.round(w * scale);
      sky.height = Math.round(h * scale);
      ctx.setTransform(sky.width / w, 0, 0, sky.height / h, 0, 0);
      const count = Math.min(112, Math.max(32, Math.round(w * h / 8400)));
      flakes.length = 0;
      while (flakes.length < count) flakes.push(flake(true));
      thrown.length = 0;
    }
    const next = new Map(), detail = Math.min(2, devicePixelRatio);
    for (const { key, host, x, y, span, cap, glyph, left, top } of placements) {
      let bank = banks.get(key);
      if (!bank || span !== bank.width || detail !== bank.ratio || cap !== bank.cap || glyph !== bank.glyph) {
        bank?.strip.remove();
        bank = makeBank(span, cap, glyph, detail);
        host.append(bank.strip);
      }
      bank.x = x;
      bank.y = y;
      bank.strip.style.left = left + 'px';
      bank.strip.style.top = top + 'px';
      next.set(key, bank);
    }
    for (const [key, bank] of banks) if (!next.has(key)) bank.strip.remove();
    banks = next;
  }

  function landed(f, from, y) {
    for (const bank of banks.values()) {
      if (y < bank.y - bank.cap || from > bank.y) continue;
      const i = Math.floor((f.x - bank.x) / step);
      if (i < 0 || i >= bank.depth.length || bank.depth[i] >= bank.peaks[i]) continue;
      const top = bank.y - bank.depth[i];
      if (from <= top && y >= top) {
        deposit(bank, i, f.size);
        return true;
      }
    }
    return false;
  }

  function draw(f) {
    // 封面和页眉体验完整雪景，表单与日常工作区内的雪花淡一些。
    const overContent = f.y > headerBottom && (!form || (f.x > form.left && f.x < form.right));
    ctx.globalAlpha = f.alpha * (overContent ? .42 : 1);
    const d = f.size * (f.crystal ? 1.95 : 1);
    if (f.crystal) {
      ctx.save();
      ctx.translate(f.x, f.y);
      ctx.rotate(f.phase + time * .7);
      ctx.drawImage(star, -d / 2, -d / 2, d, d);
      ctx.restore();
    } else ctx.drawImage(grain, f.x - d / 2, f.y - d / 2, d, d);
  }

  // 首屏排版很忙时先让出几帧，避免和登录卡片或会话列表的首绘争用。
  let warmup = 0;
  function tick(now) {
    frame = requestAnimationFrame(tick);
    if (!width && warmup++ < 4 && (!last || now - last > 64)) {
      last = now;
      return;
    }
    if (last && now - last < 1000 / 32) return;
    if (dirty) measure();
    if (!width) return;
    if (pendingSweep) sweep();
    const dt = last ? Math.min(.055, (now - last) / 1000) : .016;
    last = now;
    time += dt;
    const wind = Math.sin(time * .55) * 16;
    ctx.clearRect(0, 0, width, height);
    for (let i = 0; i < flakes.length; i++) {
      const f = flakes[i];
      const from = f.y + f.size * .28;
      f.x += (wind + 22 * Math.cos(f.phase + time * 1.45)) * dt;
      f.y += f.speed * dt;
      if (f.x < -10) f.x += width + 20;
      if (f.x > width + 10) f.x -= width + 20;
      if (f.y > height + 10 || landed(f, from, f.y + f.size * .28)) flakes[i] = flake(false);
      else draw(f);
    }
    for (let i = thrown.length - 1; i >= 0; i--) {
      const f = thrown[i];
      f.x += f.vx * dt;
      f.vy += 1250 * dt;
      f.y += f.vy * dt;
      if (f.x < -12 || f.x > width + 12 || f.y > height + 12) thrown.splice(i, 1);
      else draw(f);
    }
    for (const r of clearAreas) ctx.clearRect(r.left, r.top + 2, r.width, r.height - 4);
    for (const bank of banks.values()) if (bank.dirty) paintBank(bank);
  }

  // 高频移动事件只记录起点和终点。每次绘制至多扫一次，快速横划仍覆盖整段。
  function queueSweep(event) {
    if (!frame || dirty) return;
    const touch = event.changedTouches?.[0];
    if (!touch && (!event.isPrimary || (event.pointerType === 'touch' && 'TouchEvent' in window))) return;
    if (event.touches?.length > 1 || event.target.closest?.('dialog,.modal,button,.snow-toggle,#loginTsWrap')) {
      trail = null;
      return;
    }
    const { clientX: x, clientY: y } = touch || event;
    const id = touch ? touch.identifier : event.pointerId;
    const now = performance.now();
    const prev = trail;
    trail = { x, y, now, id };
    if (!prev || prev.id !== id || now - prev.now > 140 || !event.type.endsWith('move')) {
      pendingSweep = null;
      return;
    }
    pendingSweep = { from: pendingSweep?.from || prev, to: trail, radius: touch ? 38 : 27 };
  }

  function sweep() {
    const { from, to, radius } = pendingSweep;
    pendingSweep = null;
    const dx = to.x - from.x, dy = to.y - from.y, length = Math.hypot(dx, dy);
    if (length < 1) return;
    const left = Math.min(from.x, to.x) - radius, right = Math.max(from.x, to.x) + radius;
    const top = Math.min(from.y, to.y) - radius, bottom = Math.max(from.y, to.y) + radius;
    function hit(x, y) {
      if (x < left || x > right || y < top || y > bottom) return false;
      const t = Math.min(1, Math.max(0, ((x - from.x) * dx + (y - from.y) * dy) / (length * length)));
      return (x - from.x - t * dx) ** 2 + (y - from.y - t * dy) ** 2 <= radius * radius;
    }
    function toss(x, y, size) {
      if (thrown.length >= 36) return;
      thrown.push({ x, y, size, alpha: .95,
        vx: dx / length * random(220, 540) + random(-100, 100),
        vy: dy / length * 300 - random(120, 330) });
    }
    for (const bank of banks.values()) {
      if (bank.y < top || bank.y > bottom + bank.cap) continue;
      const first = Math.max(0, Math.ceil((left - bank.x) / step));
      const end = Math.min(bank.depth.length, 1 + Math.floor((right - bank.x) / step));
      for (let i = first; i < end; i++) {
        const px = bank.x + step * i, py = bank.y - bank.depth[i] / 2;
        if (bank.depth[i] && hit(px, py)) {
          if (i % 3 === 0) toss(px, py, random(3, 8));
          bank.depth[i] = 0;
          bank.dirty = true;
        }
      }
    }
    for (let i = 0; i < flakes.length; i++) {
      const f = flakes[i];
      if (hit(f.x, f.y)) {
        toss(f.x, f.y, f.size);
        flakes[i] = flake(false);
      }
    }
  }

  function invalidate() { dirty = true; }
  function pause() {
    cancelAnimationFrame(frame);
    frame = last = 0;
    trail = pendingSweep = null;
    thrown.length = 0;
  }

  // 毛玻璃弹层会随背景逐帧重算。手机键盘打开时，对话区完全盖住飘雪。
  const overlays = document.querySelectorAll('.modal, #phoneSheet');
  const compact = matchMedia('(max-width: 900px)');
  const reply = document.getElementById('chatInput');
  function sync() {
    const blocked = document.querySelector('.modal:not([hidden]), #phoneSheet[open]');
    if (away || document.hidden || blocked || (compact.matches && document.activeElement === reply)) {
      pause();
    } else if (!timer && !frame) {
      invalidate();
      sky.style.opacity = '';
      frame = requestAnimationFrame(tick);
    }
  }

  // 给惯性滚动、连续输入和输入法让出主线程，停下后再一次性校准积雪。
  function rest(event) {
    if (!width || (!frame && !timer)) return;
    const typing = event.type === 'input';
    if (typing && !event.target.matches?.('textarea,input:not([type=radio],[type=checkbox])')) return;
    if (frame) {
      pause();
      sky.style.opacity = '0';
    }
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = 0;
      sync();
    }, typing ? 460 : 160);
  }

  const events = new AbortController();
  const passive = { passive: true, signal: events.signal };
  const resize = new ResizeObserver(invalidate);
  // 人机验证和报错可能把居中表单的内容推移，但整张卡片的尺寸保持不变。
  for (const el of [sky, bar, login, ...surfaces, ...protectedAreas, document.getElementById('chatLayout')]) {
    resize.observe(el);
  }
  const changes = new MutationObserver(() => {
    invalidate();
    // 输入后立即切页时，旧页面的等待时间不应延续到新标题上。
    clearTimeout(timer);
    timer = 0;
    sync();
  });
  changes.observe(title, { childList: true });
  changes.observe(document.documentElement, { attributes: true, attributeFilter: ['data-skin'] });
  const overlayChanges = new MutationObserver(sync);
  for (const el of overlays) overlayChanges.observe(el, { attributes: true, attributeFilter: ['hidden', 'open'] });
  login.addEventListener('animationend', invalidate, passive);
  document.fonts?.addEventListener('loadingdone', invalidate, passive);
  window.visualViewport?.addEventListener('resize', invalidate, passive);
  addEventListener('resize', invalidate, passive);
  addEventListener('pagehide', () => { away = true; sync(); }, passive);
  addEventListener('pageshow', () => { away = false; sync(); }, passive);
  document.addEventListener('visibilitychange', sync, passive);
  compact.addEventListener('change', sync, passive);
  reply.addEventListener('focus', sync, passive);
  reply.addEventListener('blur', sync, passive);
  document.addEventListener('scroll', rest, { ...passive, capture: true });
  document.addEventListener('input', rest, passive);
  for (const type of ['pointerdown', 'pointermove', 'touchstart', 'touchmove']) {
    document.addEventListener(type, queueSweep, passive);
  }
  document.body.append(sky);
  sync();
  return () => {
    pause();
    clearTimeout(timer);
    events.abort();
    resize.disconnect();
    changes.disconnect();
    overlayChanges.disconnect();
    sky.remove();
    for (const bank of banks.values()) bank.strip.remove();
  };
}
