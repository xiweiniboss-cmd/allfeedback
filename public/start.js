// 登录页独立启动。验证身份和下载样式并行，访客无须先执行整个后台。
(async function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const ready = document.readyState === 'loading'
    ? new Promise(resolve => document.addEventListener('DOMContentLoaded', resolve, { once: true }))
    : Promise.resolve();

  async function request(path, opts) {
    opts = opts || {};
    var init = { method: opts.method || 'GET', credentials: 'same-origin', headers: {} };
    // 由启动脚本独立发起。WebKit 的 fetch 预加载可能重复请求或复用登录前的结果。
    if (path === '/api/me') init.cache = 'no-store';
    if (opts.formData) {
      init.body = opts.formData;
    } else if (opts.body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    if (opts.headers) {
      for (var hk in opts.headers) {
        if (Object.prototype.hasOwnProperty.call(opts.headers, hk)) init.headers[hk] = opts.headers[hk];
      }
    }
    var r, j = null, controller, timer;
    if ((init.method === 'GET' || path === '/api/login' || path === '/api/chat/read' || path === '/api/chat/maintenance') && typeof AbortController !== 'undefined') {
      controller = new AbortController();
      init.signal = controller.signal;
      timer = setTimeout(function () { controller.abort(); }, path === '/api/login' ? 30000 : 12000);
    }
    try {
      r = await fetch(path, init);
      j = await r.json();
    } catch (e) {
      if (!r || controller?.signal.aborted) return { ok: false, status: 0, error: '网络异常或请求超时，请重试' };
    } finally { clearTimeout(timer); }
    if (!j || typeof j !== 'object') j = { ok: false, error: '服务器出错（HTTP ' + r.status + '）' };
    j.status = r.status;
    var ra = parseInt(r.headers.get('Retry-After') || '', 10);
    if (ra > 0) j.retryAfter = ra;
    return j;
  }

  /* ---------- 主题 ---------- */
  function isDark() {
    var t = document.documentElement.getAttribute('data-theme');
    if (t) return t === 'dark';
    return window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches;
  }

  /* ---------- 登录页 Turnstile 人机验证 ---------- */
  var loginTs = (function () {
    var cfgP = null, scriptP = null, wid = null, token = '', waiters = [];
    function flush(ok, val) {
      var list = waiters; waiters = [];
      list.forEach(function (p) { ok ? p[0](val) : p[1](val); });
    }
    function fetchCfg() {
      if (!cfgP) {
        // 已登录的会话到期、主动退出和旧版接口都用独立的配置请求。
        cfgP = request('/api/turnstile-key').then(function (j) {
          if (j.ok && typeof j.required === 'boolean') return j;
          cfgP = null;
          throw new Error('无法获取人机验证配置，请重试');
        });
      }
      return cfgP;
    }
    function loadScript() {
      if (window.turnstile && typeof window.turnstile.render === 'function') return Promise.resolve();
      if (!scriptP) {
        scriptP = new Promise(function (resolve, reject) {
          var s = document.createElement('script');
          s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
          s.async = true;
          var timer = setTimeout(failed, 15000);
          function failed() {
            clearTimeout(timer);
            s.onload = s.onerror = null;
            s.remove();
            scriptP = null;
            reject(new Error('人机验证组件加载失败，请检查网络后重试'));
          }
          s.onload = function () { clearTimeout(timer); resolve(); };
          s.onerror = failed;
          document.head.appendChild(s);
        });
      }
      return scriptP;
    }
    function ensure() {
      var wrap = $('loginTsWrap'), box = $('loginTsBox');
      if (!wrap || !box) return Promise.resolve('');
      return fetchCfg().then(function (cfg) {
        if (!cfg.required) { wrap.hidden = true; return ''; }
        if (!cfg.siteKey) throw new Error('人机验证未就绪，请检查后台配置');
        wrap.hidden = false;
        return loadScript().then(function () {
          if (wid === null) {
            token = '';
            wid = window.turnstile.render(box, {
              sitekey: cfg.siteKey,
              action: 'login',
              theme: isDark() ? 'dark' : 'light',
              language: 'zh-cn',
              callback: function (t) { token = t || ''; flush(true, token); },
              'error-callback': function () { token = ''; flush(false, new Error('人机验证未通过，请重新完成验证')); return true; },
              'expired-callback': function () { token = ''; try { window.turnstile.reset(wid); } catch (e) {} },
            });
          }
          return cfg.siteKey;
        });
      });
    }
    function getToken() {
      return ensure().then(function (sk) {
        if (!sk) return '';
        var cur = token;
        if (!cur && wid !== null && window.turnstile) {
          try { cur = window.turnstile.getResponse(wid) || ''; } catch (e) {}
        }
        if (cur) return cur;
        return new Promise(function (resolve, reject) {
          // 外部组件长时间没有回调时让按钮恢复可用，仍须取得有效令牌才能提交。
          var tm = setTimeout(function () { flush(false, new Error('请先完成人机验证后再点登录')); }, 15000);
          waiters.push([
            function (v) { clearTimeout(tm); resolve(v); },
            function (e) { clearTimeout(tm); reject(e); },
          ]);
        });
      });
    }
    function reset() {
      token = '';
      if (wid !== null && window.turnstile) {
        try { window.turnstile.reset(wid); } catch (e) {}
      }
    }
    function remove() {
      token = '';
      flush(false, new Error('已取消'));
      if (wid !== null && window.turnstile) {
        try { window.turnstile.remove(wid); } catch (e) {}
      }
      wid = null;
      if ($('loginTsWrap')) $('loginTsWrap').hidden = true;
    }
    function prepare(cfg) {
      if (typeof cfg?.required !== 'boolean') return;
      cfgP = Promise.resolve(cfg);
      if (cfg.required && cfg.siteKey) loadScript().catch(function () {});
    }
    return { prepare, ensure, getToken, reset, remove };
  })();

  let dashboard, enter, initialList;
  function loadDashboard() {
    // 只下载模块。确认登录后才初始化控件、请求会话或启动轮询。
    return dashboard ??= import('/app.js?v=20261229-motion1').catch(() => null);
  }
  function prepareDashboard() {
    loadDashboard();
    if (document.hidden || ['#failures', '#parses', '#blocklist'].includes(location.hash)) return;
    // 同时取默认列表，不让网络等待模块下载、样式解析和控件初始化。
    const first = matchMedia('(max-width: 900px)').matches ? '' : '&first=1';
    const path = '/api/chat/sessions?offset=0&limit=60' + first + '&active=1';
    initialList = { path, result: request(path) };
  }
  function dashboardRequest(path, opts) {
    // 宽度、筛选条件或路由变化时，仍以后台发出的实际请求为准。
    if (!opts && initialList?.path === path) return initialList.result;
    return request(path, opts);
  }
  function startupError(message) {
    $('startupText').textContent = message;
    $('startupRetry').hidden = false;
    $('startup').hidden = false;
  }
  async function openDashboard() {
    loginTs.remove();
    $('login').hidden = true;
    $('startupText').textContent = '正在打开后台…';
    $('startup').hidden = false;
    const module = await loadDashboard();
    try {
      if (!module) return startupError('后台资源加载失败，请重新连接');
      enter ??= module.initDashboard(dashboardRequest, showLogin);
      $('startup').hidden = true;
      enter();
    } finally {
      // 只允许首屏同步发出的请求复用。切页、刷新和再次登录时不会读到旧数据。
      initialList = null;
    }
  }
  function showLogin(msg) {
    // 仅洛茜登录页请求封面。已有会话和其他皮肤不下载这张图片。
    const cover = $('loginCover');
    if (cover && !cover.src && document.documentElement.dataset.skin === 'rossi') {
      const source = cover.previousElementSibling;
      if (source?.dataset.srcset) source.srcset = source.dataset.srcset;
      cover.src = cover.dataset.src;
    }
    $('startup').hidden = true;
    $('login').hidden = false;
    $('loginErr').textContent = msg || '';
    loginTs.ensure().catch(error => {
      if (!$('login').hidden && !$('loginErr').textContent) $('loginErr').textContent = error.message;
    });
    if (!matchMedia('(max-width: 900px)').matches) $('loginKey').focus();
  }
  function progress(text) {
    const spinner = document.createElement('span');
    spinner.className = 'spin';
    $('loginBtn').replaceChildren(spinner, text);
  }

  const me = await request('/api/me');
  if (me.ok && me.admin) prepareDashboard();
  else if (me.ok) loginTs.prepare(me.turnstile);
  await ready;
  $('startupRetry').onclick = () => location.reload();
  $('loginKey').addEventListener('input', loadDashboard, { once: true });
  var loginBusy = false;
  $('loginForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    if (loginBusy) return;
    var keyVal = $('loginKey').value;
    if (!keyVal) { $('loginErr').textContent = '请输入管理密码'; return; }
    if (keyVal.length > 256) { $('loginErr').textContent = '密码长度超出限制'; return; }
    loginBusy = true;
    var btn = $('loginBtn'); btn.disabled = true; progress('验证中…');
    $('loginErr').textContent = '';
    var tsTok;
    try {
      tsTok = await loginTs.getToken();
    } catch (ve) {
      loginBusy = false;
      btn.disabled = false; btn.textContent = '登录';
      $('loginErr').textContent = (ve && ve.message) || '请先完成人机验证';
      return;
    }
    progress('登录中…');
    var hdrs = tsTok ? { 'X-Turnstile-Token': tsTok } : undefined;
    var j = await request('/api/login', { method: 'POST', body: { key: keyVal, turnstile: tsTok }, headers: hdrs });
    if (tsTok) loginTs.reset();
    loginBusy = false;
    btn.disabled = false; btn.textContent = '登录';
    if (j.ok) { $('loginKey').value = ''; prepareDashboard(); openDashboard(); }
    else {
      var msg = j.error || '登录失败';
      if (j.status === 429 && j.retryAfter) msg += '（约 ' + Math.max(1, Math.ceil(j.retryAfter / 60)) + ' 分钟后可重试）';
      $('loginErr').textContent = msg;
      $('loginKey').select();
    }
  });

  if (!me.ok) startupError(me.error || '连接后台失败');
  else if (me.admin) openDashboard();
  else showLogin(me.configured === false ? '本站还没配置管理密码' : '');
})();
