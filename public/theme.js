// 首次绘制和切换皮肤使用相同的设置。洛茜沿用之前的明暗偏好。
(function () {
  'use strict';
  var root = document.documentElement;
  var skin = 'rossi', rossiMode;
  try {
    skin = localStorage.getItem('af_skin');
    rossiMode = localStorage.getItem('af_theme');
  } catch (e) {}

  function apply(value) {
    skin = value === 'light' || value === 'dark' ? value : 'rossi';
    var mode = skin === 'rossi' ? rossiMode : skin;
    root.dataset.skin = skin;
    var siteIcon = document.getElementById('siteIcon');
    if (siteIcon) siteIcon.href = skin === 'rossi' ? '/rossi/face.svg' : '/chat.svg';
    if (mode === 'light' || mode === 'dark') root.dataset.theme = mode;
    else root.removeAttribute('data-theme');
  }

  apply(skin);
  document.addEventListener('DOMContentLoaded', function () {
    var picker = document.getElementById('skinPicker');
    picker.querySelector('input[value="' + skin + '"]').checked = true;
    picker.addEventListener('change', function (event) {
      apply(event.target.value);
      try { localStorage.setItem('af_skin', skin); } catch (e) {}
    });
  });
})();

// 等登录检查完成再按需加载。登录页和工具栏共用同一个本地偏好。
document.addEventListener('DOMContentLoaded', () => {
  const key = 'af_snow';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const contrast = matchMedia('(forced-colors: active)');
  const startup = document.getElementById('startup');
  // 启动模块本身下载失败时也能重试，正常完成后不影响登录或聊天。
  if (!startup.hidden && typeof setTimeout === 'function') {
    setTimeout(() => {
      const retry = document.getElementById('startupRetry');
      if (!startup.hidden && retry.hidden) {
        document.getElementById('startupText').textContent = '连接较慢，仍在加载…';
        retry.onclick = () => location.reload();
        retry.hidden = false;
      }
    }, 6000);
  }
  const toggle = document.querySelector('.snow-toggle');
  const loginToggle = toggle.cloneNode(true);
  document.getElementById('loginForm').append(loginToggle);
  const controls = [toggle, loginToggle];
  let choice = null, pending = false, stop;
  try { choice = localStorage.getItem(key); } catch {}

  function enabled() {
    return !contrast.matches && (choice === 'on' || (choice !== 'off' && !reduced.matches));
  }
  // 仅首次自动飘雪让封面先加载。手动切换立即生效，图片出错或超时不阻塞特效。
  const cover = document.getElementById('loginCover');
  let waitForCover = true, coverTimer;
  function coverReady() {
    clearTimeout(coverTimer);
    cover.removeEventListener('load', coverReady);
    cover.removeEventListener('error', coverReady);
    waitForCover = false;
    sync();
  }
  async function sync() {
    const on = enabled();
    for (const label of controls) {
      label.hidden = contrast.matches;
      label.title = on ? '关闭下雪特效' : '开启下雪特效';
      label.querySelector('input').checked = on;
    }
    if (!on) {
      stop?.();
      stop = null;
    } else if (!stop && !pending && !document.hidden && startup.hidden) {
      if (waitForCover && cover?.src && !cover.complete && !document.getElementById('login').hidden) {
        if (!coverTimer) {
          cover.addEventListener('load', coverReady);
          cover.addEventListener('error', coverReady);
          coverTimer = setTimeout(coverReady, 2500);
        }
        return;
      }
      pending = true;
      try {
        const { startSnow } = await import('/snow.js?v=2');
        if (enabled() && !document.hidden) stop = startSnow();
      } catch {
        // 装饰资源失败不影响登录、聊天和切换皮肤。
        for (const label of controls) label.hidden = true;
      } finally { pending = false; }
    }
  }
  for (const label of controls) {
    label.addEventListener('change', event => {
      waitForCover = false;
      choice = event.target.checked ? 'on' : 'off';
      try { localStorage.setItem(key, choice); } catch {}
      sync();
    });
  }
  addEventListener('storage', event => {
    if (event.key === key || event.key === null) {
      choice = event.newValue;
      sync();
    }
  });
  // 可能在等待封面时完成登录，后台打开后也要重新检查。
  new MutationObserver(sync).observe(startup, { attributes: true, attributeFilter: ['hidden'] });
  reduced.addEventListener('change', sync);
  contrast.addEventListener('change', sync);
  document.addEventListener('visibilitychange', sync);
  sync();
});
