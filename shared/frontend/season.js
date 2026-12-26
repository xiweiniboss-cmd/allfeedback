// BEGIN seasonal banner
(() => {
  const root = document.documentElement;
  const now = Date.now();
  if (root.dataset.holiday !== '2026' || now >= Date.parse('2027-01-02T00:00:00+08:00')) return;
  if (now >= Date.parse('2026-12-25T00:00:00+08:00')) root.classList.add('holiday-active');
  document.addEventListener('DOMContentLoaded', () => {
    const script = document.createElement('script');
    script.src = '/christmas-2026.js?v=4';
    script.onerror = () => root.classList.remove('holiday-active');
    document.head.appendChild(script);
  }, {once:true});
})();
// END seasonal banner
