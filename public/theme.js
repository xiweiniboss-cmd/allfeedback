// 尽早应用主题与皮肤，避免闪烁（外部脚本，符合 CSP）
(function () {
  var root = document.documentElement;
  try {
    var t = localStorage.getItem('af_theme');
    if (t === 'light' || t === 'dark') root.setAttribute('data-theme', t);
    // 可选皮肤：目前只有「洛茜」(rossi)。不设置时保持默认皮肤。
    if (localStorage.getItem('af_skin') === 'rossi') root.setAttribute('data-skin', 'rossi');
  } catch (e) {}

  // 顶栏「洛茜皮肤」开关
  function paint(btn) {
    var on = root.getAttribute('data-skin') === 'rossi';
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.title = on ? '换回默认皮肤' : '换成洛茜皮肤';
    var label = btn.querySelector('.skin-label');
    if (label) label.textContent = on ? '洛茜皮肤：开' : '洛茜皮肤：关';
    if (!label) btn.setAttribute('aria-label', on ? '洛茜皮肤：开（点击换回默认皮肤）' : '洛茜皮肤：关（点击换成洛茜皮肤）');
  }
  // 洛茜皮肤下输入框提示更短，窄屏不被截断；关掉皮肤时还原默认文案
  var PH = { chatInput: ['回复访客，Enter 发送', '回复访客'], chatQ: ['搜索消息、IP 或地区', '搜索消息、IP 或地区'] };
  var narrow = window.matchMedia ? window.matchMedia('(max-width: 640px)') : null;
  function placeholders() {
    var on = root.getAttribute('data-skin') === 'rossi';
    Object.keys(PH).forEach(function (id) {
      var el = document.getElementById(id); if (!el) return;
      if (!el.hasAttribute('data-ph')) el.setAttribute('data-ph', el.getAttribute('placeholder') || '');
      el.setAttribute('placeholder', on ? PH[id][narrow && narrow.matches ? 1 : 0] : el.getAttribute('data-ph'));
    });
  }
  // 侧栏一个（桌面），顶栏一个（手机，和深色模式按钮同一排）
  function wire() {
    placeholders();
    if (narrow) { if (narrow.addEventListener) narrow.addEventListener('change', placeholders); else if (narrow.addListener) narrow.addListener(placeholders); }
    var btns = ['skinBtn', 'skinBtnM'].map(function (id) { return document.getElementById(id); }).filter(Boolean);
    btns.forEach(function (btn) {
      paint(btn);
      btn.addEventListener('click', function () {
        var on = root.getAttribute('data-skin') !== 'rossi';
        if (on) root.setAttribute('data-skin', 'rossi'); else root.removeAttribute('data-skin');
        try { if (on) localStorage.setItem('af_skin', 'rossi'); else localStorage.removeItem('af_skin'); } catch (e) {}
        btns.forEach(paint);
        placeholders();
        // 图表按容器尺寸绘制，换肤后字号变化时让它们重新量一次
        try { window.dispatchEvent(new Event('resize')); } catch (e) {}
      });
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
  else wire();
})();
