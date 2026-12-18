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
  // 侧栏一个（桌面），顶栏一个（手机，和深色模式按钮同一排）
  function wire() {
    var btns = ['skinBtn', 'skinBtnM'].map(function (id) { return document.getElementById(id); }).filter(Boolean);
    btns.forEach(function (btn) {
      paint(btn);
      btn.addEventListener('click', function () {
        var on = root.getAttribute('data-skin') !== 'rossi';
        if (on) root.setAttribute('data-skin', 'rossi'); else root.removeAttribute('data-skin');
        try { if (on) localStorage.setItem('af_skin', 'rossi'); else localStorage.removeItem('af_skin'); } catch (e) {}
        btns.forEach(paint);
        // 图表按容器尺寸绘制，换肤后字号变化时让它们重新量一次
        try { window.dispatchEvent(new Event('resize')); } catch (e) {}
      });
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
  else wire();
})();
