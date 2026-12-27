// Start the login probe while the styles and main script are still loading.
if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) {
  window.afIdentity = fetch('/api/me', { credentials: 'same-origin', signal: AbortSignal.timeout(10000) })
    .catch(function () { return null; });
}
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
