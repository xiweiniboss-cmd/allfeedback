// 在线对话与运维后台前端：用户内容一律用 textContent / 属性赋值渲染，不拼 HTML
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var SVGNS = 'http://www.w3.org/2000/svg';
  var SITE_KEYS = ['douyin', 'xiaohongshu', 'bilibili', 'youtube', 'tiktok', 'kuaishou', 'weibo', 'ins', 'x', 'deepseek', 'zhijia', 'brake', 'aisitebijia', 'other'];
  var SITES = { douyin: '抖音', xiaohongshu: '小红书', bilibili: 'B站', youtube: 'YouTube', tiktok: 'TikTok', kuaishou: '快手', weibo: '微博', ins: 'Instagram', x: 'X', deepseek: 'DeepSeek', zhijia: '智驾模拟器', brake: '刹车模拟器', aisitebijia: '可乐AI比价', other: '其他' };
  var PF_SITES = ['douyin', 'xiaohongshu', 'bilibili', 'youtube', 'tiktok', 'kuaishou', 'weibo'];
  var BASE_TITLE = '在线对话与运维后台';

  var MAX_PENDING_REPLIES = 64;
  var state = {
    view: 'chat',
    authed: false,
    authEpoch: 0,
    pfSite: '', pfRange: 30, pf: null, pfSeq: 0,
    pl: { site: '', result: '', cursor: null, seq: 0 },
    chat: {
      site: '',
      status: '',
      sessions: [],
      offset: 0,
      lastPresence: 0,
      historySeq: 0,
      older: false,
      acknowledged: 0,
      summary: null,
      activeId: '',
      activeSession: null,
      messages: [],
      lastMsgId: 0,
      renderedIds: {},
      unreadTotal: 0,
      hasLoadedOnce: false,
      sound: true,
      pickFile: null,
      pickUrl: '',
      pollTimer: null,
      pollGeneration: 0,
      msgTimer: null,
      sending: false,
      activeReply: null,
      pendingReplies: new Set(),
      sessSeq: 0,
      msgSeq: 0,
    },
  };
  try {
    var savedSound = localStorage.getItem('af_chat_sound');
    if (savedSound === '0') state.chat.sound = false;
  } catch (e) {}

  /* ---------- 工具 ---------- */
  var ICONS = {
    more: 'M5 12h.1M12 12h.1M19 12h.1',
    shield: 'M12 2l9 4v6c0 5-5 9-9 10-4-1-9-5-9-10V6zM9 9l6 6m0-6-6 6',
    send: 'M2 22L16 8M6 18l1-7 7-7q7-5 8 0t-4 9h-5l2 2-3 3z',
    journal: 'M6 3h14v18H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3zM3 18a3 3 0 0 1 3-3h14M11 3v8l3-2 3 2V3',
    letter: 'M2 5h20v15H2zM2 5l10 8 10-8M2 20l7-9m6 0 7 9',
    sound: 'M11 4L5 9H2v6h3l6 5zM15 8q4 4 0 8M18 5q7 7 0 14',
    silent: 'M11 4L5 9H2v6h3l6 5zM16 9l6 6m0-6-6 6',
    paw: 'M8 14q4-7 8 0c6 6 1 8-2 7q-2-1-4 0c-3 1-8-1-2-7zM4 8a1.6 2.4 0 1 1-.1 0zM9 3a1.6 2.4 0 1 1-.1 0zM15 3a1.6 2.4 0 1 1-.1 0zM20 8a1.6 2.4 0 1 1-.1 0z',
    refresh: 'M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6',
    logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
    search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.35-4.35',
    inbox: 'M22 12h-6l-2 3h-4l-2-3H2M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z',
    alert: 'M12 9v4M12 17h.01M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z',
    check: 'M20 6L9 17l-5-5',
    trash: 'M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6',
    link: 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71',
    copy: 'M20 9h-9a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-9a2 2 0 0 0-2-2zM5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1',
    globe: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z',
    pin: 'M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0zM12 13a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
    hash: 'M4 9h16M4 15h16M10 3L8 21M16 3l-2 18',
    file: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6',
    layers: 'M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5',
    today: 'M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z',
    trend: 'M23 6l-9.5 9.5-5-5L1 18M17 6h6v6',
    play: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM10 8l6 4-6 4z',
    image: 'M19 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zM8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM21 15l-5-5L5 21',
    download: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3',
    chat: 'M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z',
    back: 'M19 12H5M12 19l-7-7 7-7',
  };
  function icon(name) {
    if (!ICONS[name]) name = 'inbox';
    var s = document.createElementNS(SVGNS, 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'ico'); s.setAttribute('aria-hidden', 'true');
    s.setAttribute('data-icon', name);
    var p = document.createElementNS(SVGNS, 'path'); p.setAttribute('d', ICONS[name]); s.appendChild(p);
    return s;
  }
  var tabIcons = { chat: 'letter', pf: 'alert', pl: 'journal', bl: 'shield' };
  $('segView').querySelectorAll('button').forEach(function (button) {
    button.prepend(icon(tabIcons[button.dataset.v]));
  });
  $('chatSendBtn').prepend(icon('send'));
  $('chatCopyAllBtn').prepend(icon('copy'));
  $('chatLookParsesBtn').prepend(icon('layers'));
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = String(text);
    return e;
  }
  function svgEl(tag, attrs) {
    var e = document.createElementNS(SVGNS, tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  }
  function siteKey(s) { return SITE_KEYS.indexOf(s) >= 0 ? s : 'other'; }
  function toast(t) {
    var e = $('toast'); e.textContent = t; e.hidden = false;
    clearTimeout(toast._t); toast._t = setTimeout(function () { e.hidden = true; }, 2400);
  }
  function fmtDateTime(ms) {
    if (!ms) return '';
    return new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ');
  }
  function fmtAbs(ms) {
    return fmtDateTime(ms);
  }
  function fmtRel(ms) {
    var d = (Date.now() - ms) / 1000;
    if (d < 60) return '刚刚';
    if (d < 3600) return Math.floor(d / 60) + ' 分钟前';
    if (d < 86400) return Math.floor(d / 3600) + ' 小时前';
    if (d < 86400 * 30) return Math.floor(d / 86400) + ' 天前';
    if (d < 86400 * 365) return Math.floor(d / 86400 / 30) + ' 个月前';
    return Math.floor(d / 86400 / 365) + ' 年前';
  }
  function dayCN(ms) { return new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 10); }
  function fmtPoints(n) { return (typeof n === 'number' && isFinite(n)) ? String(n) : '—'; }
  function fmtBalanceTime(iso) {
    var ms = Date.parse(iso);
    if (!ms) return '';
    return new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ') + ' 北京时间';
  }
  async function loadBalance() {
    var epoch = state.authEpoch;
    var btn = $('balanceRefreshBtn');
    if (btn) btn.disabled = true;
    $('balanceTotal').textContent = '…';
    var j = await api('/api/redfox-balance');
    if (btn) btn.disabled = false;
    if (!isCurrentLogin(epoch)) return false;
    if (!j.ok) {
      $('balanceTotal').textContent = '—';
      $('balanceDetail').textContent = j.error || '暂时无法查询余额';
      $('balanceTime').textContent = '';
      return;
    }
    $('balanceTotal').textContent = fmtPoints(j.totalAvailablePoints);
    $('balanceDetail').textContent = '免费 ' + fmtPoints(j.freeAvailablePoints) + ' · 付费 ' + fmtPoints(j.paidAvailablePoints);
    $('balanceTime').textContent = fmtBalanceTime(j.checkedAt);
    return true;
  }

  function playChime() {
    if (!state.chat.sound) return;
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      var ctx = playChime._ctx || (playChime._ctx = new AC());
      if (ctx.state === 'suspended') ctx.resume().catch(function () {});
      var t = ctx.currentTime;
      [659.25, 880].forEach(function (freq, i) {
        var o = ctx.createOscillator();
        var g = ctx.createGain();
        o.type = 'sine';
        o.frequency.setValueAtTime(freq, t + i * 0.09);
        g.gain.setValueAtTime(0.001, t + i * 0.09);
        g.gain.exponentialRampToValueAtTime(0.11, t + i * 0.09 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0008, t + i * 0.09 + 0.22);
        o.connect(g); g.connect(ctx.destination);
        o.start(t + i * 0.09); o.stop(t + i * 0.09 + 0.24);
      });
    } catch (e) {}
  }

  function copyFallback(text) {
    var ta = el('textarea'); ta.value = text; ta.setAttribute('readonly', '');
    ta.className = 'clip-ta';
    document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, text.length);
    var ok; try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove();
    return ok;
  }
  function copyText(text, okMsg) {
    var done = function (ok) { toast(ok ? (okMsg || '已复制') : '复制失败，请手动选择文字复制'); };
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(copyFallback(text)); });
    } else done(copyFallback(text));
  }
  function confirmBox(title, text, okText) {
    return new Promise(function (resolve) {
      var m = $('modal'); $('modalTitle').textContent = title; $('modalText').textContent = text; $('modalOk').textContent = okText || '确定';
      m.hidden = false; $('modalCancel').focus();
      function done(v) { m.hidden = true; $('modalOk').onclick = $('modalCancel').onclick = m.onclick = null; document.removeEventListener('keydown', esc); resolve(v); }
      function esc(e) { if (e.key === 'Escape') done(false); }
      $('modalOk').onclick = function () { done(true); };
      $('modalCancel').onclick = function () { done(false); };
      m.onclick = function (e) { if (e.target === m) done(false); };
      document.addEventListener('keydown', esc);
    });
  }
  async function api(path, opts) {
    var epoch = state.authEpoch;
    opts = opts || {};
    var init = { method: opts.method || 'GET', credentials: 'same-origin', headers: {} };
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
    if ((init.method === 'GET' || path === '/api/chat/read' || path === '/api/chat/maintenance') && typeof AbortController !== 'undefined') {
      controller = new AbortController();
      init.signal = controller.signal;
      timer = setTimeout(function () { controller.abort(); }, 12000);
    }
    try {
      if (path === '/api/me' && window.afIdentity) {
        r = await window.afIdentity;
        delete window.afIdentity;
        if (!r) return { ok: false, status: 0, error: '连接超时或网络不可用' };
      } else r = await fetch(path, init);
      j = await r.json();
    } catch (e) {
      if (!r || controller?.signal.aborted) return { ok: false, status: 0, error: '网络异常或请求超时，请重试' };
    } finally { clearTimeout(timer); }
    if (!j || typeof j !== 'object') j = { ok: false, error: '服务器出错（HTTP ' + r.status + '）' };
    j.status = r.status;
    var ra = parseInt(r.headers.get('Retry-After') || '', 10);
    if (ra > 0) j.retryAfter = ra;
    if (r.status === 401 && path !== '/api/login' && epoch === state.authEpoch) showLogin('登录已过期，请重新登录');
    return j;
  }

  // 手机抽屉借用已有控件，保留按钮事件、轮询与最新状态。
  var compactRoom = matchMedia('(max-width: 900px)');
  var phone = matchMedia('(max-width: 860px)');
  var sheet = $('phoneSheet');
  var restoreSheet = [];
  function closePhoneSheet() {
    if (sheet.open) sheet.close();
    restoreSheet.forEach(function (move) { move.slot.replaceWith(move.node); });
    restoreSheet = [];
  }
  function openPhoneSheet(title, selectors) {
    closePhoneSheet();
    $('sheetTitle').textContent = title;
    selectors.forEach(function (selector) {
      var node = document.querySelector(selector);
      var slot = document.createComment('mobile');
      node.replaceWith(slot);
      restoreSheet.push({ slot: slot, node: node });
      $('sheetBody').appendChild(node);
    });
    sheet.showModal();
  }
  ['phoneTools', 'phoneRoom'].forEach(function (id) { $(id).appendChild(icon('more')); });
  $('showDetails').addEventListener('click', function () {
    var target = document.querySelector(state.view === 'pf' ? '.pf-samples' : '.record-filters');
    target.scrollIntoView({ block: 'start' });
  });
  $('phoneSites').addEventListener('click', function () {
    openPhoneSheet('选择站点', ['#siteNav']);
  });
  $('phoneTools').addEventListener('click', function () {
    openPhoneSheet('余额与工具', ['#balance', '.topbar-actions', '.chat-bar-right']);
  });
  $('phoneRoom').addEventListener('click', function () {
    openPhoneSheet('对话操作', ['.chat-room-acts']);
  });
  sheet.addEventListener('cancel', closePhoneSheet);
  sheet.addEventListener('click', function (event) {
    var b = event.target.closest('button');
    if (event.target === sheet) {
      var rect = sheet.getBoundingClientRect();
      if (event.clientY < rect.top || event.clientX < rect.left || event.clientX > rect.right) closePhoneSheet();
    }
    if (b && !['chatSoundBtn', 'balanceRefreshBtn'].includes(b.id)) closePhoneSheet();
  });
  [phone, compactRoom].forEach(function (query) {
    query.addEventListener('change', closePhoneSheet);
  });
  // 手机输入法会覆盖部分布局视口。输入时让对话区贴合可视范围。
  if (window.visualViewport) {
    var viewport = window.visualViewport;
    function fitRoom() {
      var room = $('chatLayout');
      var typing = compactRoom.matches && room.classList.contains('in-room') &&
        document.activeElement === $('chatInput') && viewport.scale === 1;
      var changed = room.style.height !== Math.round(viewport.height) + 'px';
      room.style.height = typing ? Math.round(viewport.height) + 'px' : '';
      room.style.top = typing ? Math.round(viewport.offsetTop) + 'px' : '';
      if (typing && changed) scrollChatBottom(true);
    }
    viewport.addEventListener('resize', fitRoom);
    viewport.addEventListener('scroll', fitRoom);
    $('chatInput').addEventListener('focus', fitRoom);
    $('chatInput').addEventListener('blur', fitRoom);
    $('chatInput').addEventListener('input', function () {
      if (compactRoom.matches) scrollChatBottom(false);
    });
  }

  /* ---------- 主题 ---------- */
  function isDark() {
    var t = document.documentElement.getAttribute('data-theme');
    if (t) return t === 'dark';
    return window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches;
  }
  /* ---------- 登录 ---------- */
  function isCurrentLogin(epoch) {
    return state.authed && epoch === state.authEpoch;
  }
  function stopChatPolling() {
    state.chat.pollGeneration++;
    clearTimeout(state.chat.pollTimer); state.chat.pollTimer = null;
    clearTimeout(state.chat.msgTimer); state.chat.msgTimer = null;
  }
  function clearSensitiveDom() {
    qualitySeq++;
    $('invoiceForm').reset?.();
    $('alertBadge').hidden=true;
    $('mediaAlerts').textContent=$('costTable').textContent=$('invoiceStatus').textContent='';
    $('qualityTable').textContent = $('qualitySummary').textContent = '';
    state.chat.sessions = [];
    state.chat.offset = state.chat.lastPresence = 0;
    state.chat.hasLoadedOnce = false;
    maintenanceAt = 0;
    state.chat.sessSeq++;
    state.chat.msgSeq++;
    state.chat.historySeq++;
    state.pl.seq++;
    state.pfSeq++;
    plStatsSeq++;
    $('chatPager').hidden = $('petModal').hidden = true;
    $('petSlots').textContent = '';
    $('petSlots').removeAttribute('data-version');
    state.chat.summary = null;
    setActiveChat(null);
    state.chat.pendingReplies.clear();
    $('chatInput').value = '';
    clearPickImage();
    state.chat.messages = [];
    state.chat.lastMsgId = 0;
    state.chat.renderedIds = {};
    state.chat.unreadTotal = 0;
    state.pf = null;
    ['chatSessions', 'chatMsgs', 'pfSamples', 'plList', 'blList'].forEach(function (id) {
      var node = $(id);
      if (node) node.textContent = '';
    });
    $('chatLayout').classList.remove('in-room');
    if ($('chatActiveRoom')) $('chatActiveRoom').hidden = true;
    if ($('chatEmptyRoom')) $('chatEmptyRoom').hidden = false;
    if ($('balanceTotal')) $('balanceTotal').textContent = '—';
    if ($('balanceDetail')) $('balanceDetail').textContent = '免费 — · 付费 —';
    if ($('balanceTime')) $('balanceTime').textContent = '';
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
        cfgP = fetch('/api/turnstile-key', { cache: 'no-store', credentials: 'same-origin' })
          .then(function (r) { return r.json(); })
          .then(function (j) { return { siteKey: (j && j.ok && j.siteKey) ? String(j.siteKey).trim() : '', required: !!(j && j.required) }; })
          .catch(function () { cfgP = null; return { siteKey: '', required: true, err: true }; });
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
          s.onload = function () { resolve(); };
          s.onerror = function () { scriptP = null; reject(new Error('人机验证组件加载失败，请检查网络后重试')); };
          document.head.appendChild(s);
        });
      }
      return scriptP;
    }
    function ensure() {
      var wrap = $('loginTsWrap'), box = $('loginTsBox');
      if (!wrap || !box) return Promise.resolve('');
      return fetchCfg().then(function (cfg) {
        if (cfg.err) throw new Error('无法获取人机验证配置，请刷新重试');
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
          var tm = setTimeout(function () { reject(new Error('请先完成人机验证后再点登录')); }, 90000);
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
    return { ensure: ensure, getToken: getToken, reset: reset, remove: remove };
  })();

  function showLogin(msg) {
    state.authed = false;
    syncTabMotion();
    // 即使立刻重新登录，旧请求和等待响应的轮询也不能在新登录周期继续。
    state.authEpoch++;
    stopChatPolling();
    clearSensitiveDom();
    syncUnreadIndicators(0);
    $('app').hidden = true; $('login').hidden = false;
    $('loginErr').textContent = msg || '';
    loginTs.ensure().catch(function () {});
    closePhoneSheet();
    if (!compactRoom.matches) setTimeout(function () { $('loginKey').focus(); }, 30);
  }
  function showApp() { state.authed = true; loginTs.remove(); $('login').hidden = true; $('app').hidden = false; }
  var loginBusy = false;
  $('loginForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    if (loginBusy) return;
    var keyVal = $('loginKey').value;
    if (!keyVal) { $('loginErr').textContent = '请输入管理密码'; return; }
    if (keyVal.length > 256) { $('loginErr').textContent = '密码长度超出限制'; return; }
    loginBusy = true;
    var btn = $('loginBtn'); btn.disabled = true; btn.textContent = ''; btn.appendChild(el('span', 'spin')); btn.appendChild(el('span', null, '验证中…'));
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
    btn.textContent = ''; btn.appendChild(el('span', 'spin')); btn.appendChild(el('span', null, '登录中…'));
    var hdrs = tsTok ? { 'X-Turnstile-Token': tsTok } : undefined;
    var j = await api('/api/login', { method: 'POST', body: { key: keyVal, turnstile: tsTok }, headers: hdrs });
    if (tsTok) loginTs.reset();
    loginBusy = false;
    btn.disabled = false; btn.textContent = '登录';
    if (j.ok) { $('loginKey').value = ''; enterDashboard(); }
    else {
      var msg = j.error || '登录失败';
      if (j.status === 429 && j.retryAfter) msg += '（约 ' + Math.max(1, Math.ceil(j.retryAfter / 60)) + ' 分钟后可重试）';
      $('loginErr').textContent = msg;
      $('loginKey').select();
    }
  });
  async function logout() {
    var epoch = state.authEpoch;
    if (!(await confirmBox('退出登录', '确定要退出管理后台吗？退出后解析站访客将看到离线状态。', '退出'))) return;
    if (!isCurrentLogin(epoch)) return;
    state.authed = false;
    await api('/api/logout', { method: 'POST', body: {} });
    if (epoch === state.authEpoch) showLogin('已退出登录');
  }

  /* ---------- 通用组件 ---------- */
  function kpi(label, value, sub, ico) {
    var c = el('div', 'kpi');
    var i = el('div', 'kpi-ico'); i.appendChild(icon(ico)); c.appendChild(i);
    var b = el('div');
    b.appendChild(el('div', 'kpi-label', label));
    if (value === null) b.appendChild(el('div', 'skel'));
    else b.appendChild(el('div', 'kpi-val', value));
    if (sub) b.appendChild(el('div', 'kpi-sub', sub));
    c.appendChild(b);
    return c;
  }
  function skeletons() {
    var f = document.createDocumentFragment();
    for (var i = 0; i < 3; i++) {
      var c = el('div', 'sk-card');
      [['30%', 22], ['92%', 14], ['70%', 14], ['45%', 12]].forEach(function (x) { var s = el('div', 'skel'); s.style.width = x[0]; s.style.height = x[1] + 'px'; c.appendChild(s); });
      f.appendChild(c);
    }
    return f;
  }
  function stateBox(kind, title, text, btnText, onBtn) {
    var s = el('div', 'state' + (kind === 'error' ? ' error' : ''));
    var i = el('div', 'state-ico'); i.appendChild(icon(kind === 'error' ? 'alert' : 'inbox')); s.appendChild(i);
    s.appendChild(el('h3', null, title)); s.appendChild(el('p', null, text));
    if (btnText) { var b = el('button', 'btn', btnText); b.type = 'button'; b.addEventListener('click', onBtn); s.appendChild(b); }
    return s;
  }
  function metaItem(ic, text, title) { var s = el('span'); s.appendChild(icon(ic)); s.appendChild(el('span', null, text)); if (title) s.title = title; return s; }
  function seg(id, onChange) {
    var g = $(id);
    g.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      g.querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-checked', x === b ? 'true' : 'false'); });
      onChange(b.getAttribute('data-v'), b);
    });
  }

  /* ---------- 在线对话 ---------- */
  function syncUnreadIndicators(n) {
    var count = n > 99 ? '99+' : String(n);
    var label = n > 0 ? '，' + n + ' 条未读消息' : '';
    var badge = $('chatTabBadge');
    var backBadge = $('chatBackBadge');
    badge.textContent = backBadge.textContent = n > 0 ? count : '';
    badge.hidden = backBadge.hidden = n <= 0;
    if (n > 0) badge.parentElement.setAttribute('aria-label', '在线对话' + label);
    else badge.parentElement.removeAttribute('aria-label');
    $('chatBackBtn').setAttribute('aria-label', '返回会话列表' + label);
    document.title = n > 0 ? '(' + n + '条新消息) ' + BASE_TITLE : BASE_TITLE;
  }

  function paintSoundBtn() {
    var b = $('chatSoundBtn');
    b.textContent = state.chat.sound ? '提示音：开' : '提示音：关';
    b.prepend(icon(state.chat.sound ? 'sound' : 'silent'));
    b.setAttribute('aria-pressed', state.chat.sound ? 'true' : 'false');
  }

  function setSectionTitle(label, site) {
    var name = site && (SITES[site] || site);
    $('pageTitle').replaceChildren(el('span', 'desktop-site', name ? name + ' ' : ''), label);
    $('phoneSiteName').textContent = name || '全部站点';
  }

  function chatTitle() {
    var s = state.chat.site;
    setSectionTitle('在线对话', s);
    $('pageSub').textContent = '保持本页打开，访客在解析站将看到「站长在线」状态并可实时沟通';
  }

  function renderChatNav(summary) {
    if (state.view !== 'chat') return;
    var nav = $('siteNav'); nav.textContent = '';
    nav.appendChild(el('div', 'nav-label', '对话站点'));
    var items = [{ site: '', label: '全部站点', total: summary ? summary.total : 0, unread: summary ? summary.unread : 0 }]
      .concat((summary && summary.sites) || []);
    items.forEach(function (s) {
      var b = el('button', 'nav-item ' + (s.site ? 's-' + siteKey(s.site) : 's-all')); b.type = 'button';
      b.setAttribute('aria-current', state.chat.site === s.site ? 'true' : 'false');
      b.appendChild(el('span', 'dot'));
      b.appendChild(el('span', 'name', s.label || SITES[s.site] || s.site));
      if (s.unread) { var bd = el('span', 'badge', s.unread); bd.title = s.unread + ' 条未读消息'; b.appendChild(bd); }
      b.appendChild(el('span', 'count', s.total));
      b.addEventListener('click', function () {
        state.chat.site = s.site;
        chatTitle();
        loadChatSessions(false);
      });
      nav.appendChild(b);
    });
  }

  // Only the DeepSeek welcome entry issues ch_guest_ session IDs.
  function isWelcomeGuest(s) {
    return s && s.site === 'deepseek' && s.id.startsWith('ch_guest_');
  }

  function visitorName(s) {
    return isWelcomeGuest(s) ? '游客' : '访客';
  }

  function sessionLabel(s) {
    if (isWelcomeGuest(s)) return '游客 · ' + s.id.slice(-6);
    var geo = [s.region, s.city].filter(Boolean).join(' · ') || s.country;
    if (geo && s.ip) return geo + ' (' + s.ip + ')';
    return geo || s.ip || s.id.slice(0, 14);
  }

  function renderChatSessions() {
    var box = $('chatSessions');
    box.textContent = '';
    var list = state.chat.sessions || [];
    if (!list.length) {
      var filtered = state.chat.site || state.chat.status || $('chatQ').value.trim();
      box.appendChild(stateBox('empty', filtered ? '没有匹配的对话' : '暂时没有访客对话', filtered ? '换个关键词或筛选条件试试' : '访客点击解析站上的可露希尔桌宠发消息后，会立刻出现在这里'));
      return;
    }
    list.forEach(function (s) {
      var active = s.id === state.chat.activeId;
      var item = el('button', 'chat-sess-item s-' + siteKey(s.site) + (active ? ' active' : '') + (s.unreadAdmin ? ' unread' : '') + (s.status === 'closed' ? ' closed' : ''));
      item.type = 'button';
      var top = el('div', 'cs-top');
      top.appendChild(el('span', 'chip site', s.siteLabel || SITES[s.site] || s.site));
      if (s.status === 'closed') top.appendChild(el('span', 'chip st-done', '已结束'));
      var ts = s.lastMsgAt || s.createdAt;
      var tm = el('span', 'cs-time');
      if (ts) {
        var stamp = fmtDateTime(ts);
        tm.appendChild(el('span', 'full-date', stamp));
        tm.appendChild(el('span', 'short-date', stamp.slice(0, 10) === dayCN(Date.now()) ? stamp.slice(11) : stamp.slice(5, 10)));
      }
      if (ts) tm.title = fmtRel(ts) + ' · 北京时间 ' + fmtDateTime(ts);
      top.appendChild(tm);
      item.appendChild(top);

      var mid = el('div', 'cs-peer', sessionLabel(s));
      mid.title = sessionLabel(s);
      item.appendChild(mid);

      var bot = el('div', 'cs-bot');
      var preview = (s.lastSender === 'admin' ? '我：' : '') + (s.lastMsg || '（新对话）');
      bot.appendChild(el('span', 'cs-preview', preview));
      if (s.unreadAdmin > 0) bot.appendChild(el('span', 'badge', s.unreadAdmin > 99 ? '99+' : s.unreadAdmin));
      item.appendChild(bot);

      item.addEventListener('click', function () { selectChatSession(s); });
      box.appendChild(item);
    });
  }

  var maintenanceAt = 0;
  async function checkMaintenance(force) {
    if (!force && Date.now() - maintenanceAt < 45000) return;
    maintenanceAt = Date.now();
    var epoch = state.authEpoch;
    var j = await api('/api/chat/maintenance', { method: 'POST', body: {} });
    if (!isCurrentLogin(epoch)) return;
    var queue = j.cleanup;
    $('cleanupWarning').hidden = !!(queue && queue.available && !queue.failed);
    $('cleanupRetry').hidden = !(queue && queue.available && queue.retryable);
    $('cleanupStatus').textContent = !queue ? '暂时无法读取附件清理状态'
      : !queue.available ? '附件存储未绑定，清理任务已暂停'
      : '附件清理连续失败 ' + queue.failed + ' 项，当前可重试 ' + queue.retryable + ' 项。'
        + (!queue.retryable && queue.earliestRetry ? '最早可在 ' + new Date(queue.earliestRetry).toLocaleString() + ' 重试。' : '')
        + (queue.quarantined ? '其中 ' + queue.quarantined + ' 项已隔离，请联系运维核查。' : '');
  }

  var sessionPageSize = 60;
  var sessionFilter = '';
  async function loadChatSessions(silent, requestedOffset) {
    if (!state.authed) return false;
    var epoch = state.authEpoch;
    var my = ++state.chat.sessSeq;
    var p = new URLSearchParams();
    var summaryOnly = document.hidden || state.view !== 'chat';
    var heartbeat = !document.hidden && Date.now() - state.chat.lastPresence >= 12000;
    if (state.chat.site) p.set('site', state.chat.site);
    if (state.chat.status) p.set('status', state.chat.status);
    if ($('chatQ').value.trim()) p.set('q', $('chatQ').value.trim());
    var filter = p.toString();
    var offset = filter !== sessionFilter ? 0 : requestedOffset ?? state.chat.offset;
    if (summaryOnly) p = new URLSearchParams({ summary: '1' });
    else {
      p.set('offset', offset);
      p.set('limit', sessionPageSize);
    }
    if (heartbeat) p.set('active', '1');
    var j = await api('/api/chat/sessions?' + p.toString());
    if (!isCurrentLogin(epoch) || my !== state.chat.sessSeq) return false;
    if (!j.ok) {
      if (!silent && !summaryOnly) toast(j.error || '会话同步失败，请重试');
      return false;
    }
    if (heartbeat) state.chat.lastPresence = Date.now();
    if (j.siteNames) SITES = j.siteNames;
    var prevUnread = state.chat.unreadTotal;
    var nextUnread = j.summary ? (j.summary.unread || 0) : 0;
    if (state.chat.hasLoadedOnce && nextUnread > prevUnread) playChime();
    state.chat.hasLoadedOnce = true;
    state.chat.unreadTotal = nextUnread;
    if (nextUnread !== prevUnread) syncUnreadIndicators(nextUnread);
    if (summaryOnly || state.view !== 'chat' || document.hidden) return true;
    var changedPage = offset !== state.chat.offset || sessionFilter !== filter;
    var changedItems = changedPage || !state.chat.summary ||
      JSON.stringify(state.chat.sessions) !== JSON.stringify(j.items);
    var changedSummary = changedPage || JSON.stringify(state.chat.summary) !== JSON.stringify(j.summary);
    sessionFilter = filter;
    state.chat.offset = offset;
    state.chat.sessions = j.items || [];
    state.chat.summary = j.summary || null;
    $('chatPager').hidden = !offset && !j.more;
    if (changedPage || !$('chatPage').textContent) $('chatPage').textContent = '第 ' + (1 + offset / sessionPageSize) + ' 页';
    $('chatPrev').disabled = !offset;
    $('chatNext').disabled = !j.more;
    if (changedSummary) renderChatNav(j.summary);
    if (changedItems) {
      renderChatSessions();
      if (changedPage) $('chatSessions').scrollTop = 0;
      var found = state.chat.sessions.find(function (x) { return x.id === state.chat.activeId; });
      if (found) { state.chat.activeSession = found; renderChatRoomHead(found); }
    }
    if (!silent && !state.chat.activeId && state.chat.sessions.length && window.innerWidth > 900) {
      return selectChatSession(state.chat.sessions[0]);
    }
    return true;
  }

  function renderChatRoomHead(s) {
    var siteChip = $('chatPeerSite');
    siteChip.textContent = s.siteLabel || SITES[s.site] || s.site;
    siteChip.className = 'chip site s-' + siteKey(s.site);
    var stChip = $('chatPeerStatus');
    stChip.textContent = s.status === 'closed' ? '已结束' : '进行中';
    stChip.className = 'chip ' + (s.status === 'closed' ? 'st-done' : 'res-ok');
    $('chatPeerTitle').textContent = isWelcomeGuest(s) ? '游客' : sessionLabel(s);
    var metaParts = [];
    if (isWelcomeGuest(s)) {
      var address = [s.country, s.region, s.city, s.ip].filter(Boolean).join(' · ');
      if (address) metaParts.push(address);
    }
    if (s.deviceId) metaParts.push('设备 ' + s.deviceId.slice(0, 12));
    if (s.page) metaParts.push(s.page.replace(/^https?:\/\//, ''));
    metaParts.push('会话 ' + s.id);
    $('chatPeerMeta').textContent = metaParts.join(' · ');
    $('chatToggleStatusBtn').textContent = s.status === 'closed' ? '重新打开' : '结束对话';
    $('chatBlockIpBtn').hidden = !s.ipBlockValue;
    $('chatLookParsesBtn').hidden = !(s.ip || s.deviceId);
  }

  function chatFileUrl(m, download) {
    var u = '/api/file?key=' + encodeURIComponent(m.attKey);
    if (download) u += '&download=1&name=' + encodeURIComponent(m.attName || m.attKey.split('/').pop());
    return u;
  }

  async function downloadChatFile(m, btn) {
    if (!state.authed || !m || !m.attKey) return;
    var epoch = state.authEpoch;
    if (btn) btn.disabled = true;
    var st;
    try {
      var r = await fetch(chatFileUrl(m, false), { credentials: 'same-origin', cache: 'no-store', headers: { Range: 'bytes=0-0' } });
      // 探测只看状态码，取消响应流失败也不应阻塞下载或影响 401 处理。
      try { if (r.body && r.body.cancel) Promise.resolve(r.body.cancel()).catch(function () {}); } catch (e) {}
      st = r.status === 416 ? 200 : r.status;
    } catch (e) { st = 0; }
    if (!isCurrentLogin(epoch)) return;
    if (btn) btn.disabled = false;
    if (st === 401) { showLogin('登录已过期，请重新登录'); return; }
    if (st >= 200 && st < 300) {
      var a = el('a');
      a.href = chatFileUrl(m, true);
      a.setAttribute('download', '');
      a.rel = 'noopener';
      a.hidden = true;
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { a.remove(); }, 1000);
      toast('开始下载：' + (m.attName || m.attKey.split('/').pop()));
    } else {
      toast(st === 404 ? '文件不存在（可能已删除）' : st === 0 ? '网络错误，下载失败' : '下载失败（HTTP ' + st + '）');
    }
  }

  function chatTranscriptText(s, msgs) {
    var geo = [s.country, s.region, s.city].filter(Boolean).join(' · ');
    var head = [
      '站点：' + (s.siteLabel || SITES[s.site] || s.site),
      s.ip ? 'IP：' + s.ip + (geo ? '（' + geo + '）' : '') : (geo ? '地区：' + geo : ''),
      s.page ? '页面：' + s.page : '',
      '会话：' + s.id,
    ].filter(Boolean).join('\n');
    var lines = (msgs || []).map(function (m) {
      var who = m.sender === 'admin' ? '站长' : visitorName(s);
      var tm = m.createdAt ? fmtAbs(m.createdAt) : '';
      var parts = [];
      if (m.body) parts.push(m.body);
      if (m.attKey) parts.push('[附件：' + (m.attName || m.attKey.split('/').pop()) + ']');
      return '[' + tm + '] ' + who + '：' + parts.join(' ');
    }).join('\n');
    return head + (lines ? '\n---\n' + lines : '');
  }

  function appendChatMessage(m) {
    if (state.chat.renderedIds[m.id]) return false;
    // A send receipt may arrive before intervening visitor messages.
    var list = state.chat.messages;
    var at = list.length;
    while (at && list[at - 1].id > m.id) at--;
    var next = at < list.length ? state.chat.renderedIds[list[at].id] : null;
    list.splice(at, 0, m);
    var row = el('div', 'cm-row ' + (m.sender === 'admin' ? 'is-admin' : 'is-user'));
    var bub = el('div', 'cm-bubble');
    if (m.body) bub.appendChild(el('div', 'cm-text', m.body));
    var isImg = false, isVid = false;
    if (m.attKey) {
      var src = chatFileUrl(m, false);
      var fname = m.attName || m.attKey.split('/').pop();
      isImg = /^image\/(png|jpe?g|pjpeg|gif|webp|heic|heif|avif|bmp)$/i.test(m.attType || '');
      isVid = /^video\//i.test(m.attType || '');
      if (isImg) {
        var a = el('a', 'cm-img-link');
        a.href = src; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.title = fname + '（点击查看原图）';
        var img = el('img', 'cm-img');
        img.src = src; img.alt = fname; img.loading = 'lazy';
        a.appendChild(img);
        bub.appendChild(a);
      } else if (isVid) {
        var vid = el('video', 'cm-video');
        vid.src = src; vid.controls = true; vid.preload = 'metadata'; vid.setAttribute('playsinline', '');
        bub.appendChild(vid);
      } else {
        var fa = el('a', 'cm-file-link');
        fa.href = chatFileUrl(m, true); fa.setAttribute('download', ''); fa.rel = 'noopener noreferrer';
        fa.appendChild(icon('file')); fa.appendChild(el('span', null, fname));
        bub.appendChild(fa);
      }
    }
    row.appendChild(bub);
    var foot = el('div', 'cm-foot');
    var who = m.sender === 'admin' ? '我' : visitorName(state.chat.activeSession);
    foot.appendChild(el('span', 'cm-time', who + ' · ' + (m.createdAt ? fmtAbs(m.createdAt) : '')));
    if (m.body) {
      var cpBtn = el('button', 'cm-act'); cpBtn.type = 'button'; cpBtn.title = '复制这条消息文字';
      cpBtn.appendChild(icon('copy')); cpBtn.appendChild(el('span', null, '复制'));
      cpBtn.addEventListener('click', function () { copyText(m.body, '已复制消息内容'); });
      foot.appendChild(cpBtn);
    }
    if (m.attKey) {
      var dlBtn = el('button', 'cm-act'); dlBtn.type = 'button'; dlBtn.title = '下载原文件：' + (m.attName || m.attKey.split('/').pop());
      dlBtn.appendChild(icon('download'));
      dlBtn.appendChild(el('span', null, isVid ? '下载视频' : isImg ? '下载图片' : '下载文件'));
      dlBtn.addEventListener('click', function () { downloadChatFile(m, dlBtn); });
      foot.appendChild(dlBtn);
    }
    row.appendChild(foot);
    state.chat.renderedIds[m.id] = row;
    if (next) $('chatMsgs').insertBefore(row, next);
    else $('chatMsgs').appendChild(row);
    return true;
  }

  function scrollChatBottom(force) {
    var box = $('chatMsgs');
    var nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
    if (force || nearBottom) box.scrollTop = box.scrollHeight;
  }

  function clearPickImage() {
    if (state.chat.pickUrl) { try { URL.revokeObjectURL(state.chat.pickUrl); } catch (e) {} }
    state.chat.pickFile = null;
    state.chat.pickUrl = '';
    $('chatImgInput').value = '';
    $('chatPickPreview').hidden = true;
    $('chatPickName').textContent = '';
    $('chatPickImg').hidden = true; $('chatPickImg').removeAttribute('src');
    $('chatPickVid').hidden = true; $('chatPickVid').removeAttribute('src');
  }

  function setPickImage(file) {
    if (!file) return;
    var isImg = /^image\/(png|jpe?g|pjpeg|gif|webp|heic|heif|avif|bmp)$/i.test(file.type || '');
    var isVid = /^video\/[a-z0-9.+-]+$/i.test(file.type || '');
    if (!isImg && !isVid) {
      toast('只支持发送常见格式的图片和视频');
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      toast('单个附件不能超过 20MB');
      return;
    }
    clearPickImage();
    state.chat.pickFile = file;
    state.chat.pickUrl = URL.createObjectURL(file);
    if (isVid) {
      $('chatPickVid').src = state.chat.pickUrl;
      $('chatPickVid').hidden = false;
    } else {
      $('chatPickImg').src = state.chat.pickUrl;
      $('chatPickImg').hidden = false;
    }
    $('chatPickName').textContent = (file.name || (isVid ? '视频' : '图片')) + ' (' + Math.max(1, Math.round(file.size / 1024)) + ' KB)';
    $('chatPickPreview').hidden = false;
  }

  function setChatSending(reply) {
    var sending = !!reply;
    state.chat.activeReply = reply;
    state.chat.sending = sending;
    var btn = $('chatSendBtn');
    btn.disabled = sending;
    if (sending) btn.textContent = '发送中…';
    else btn.replaceChildren(icon('send'), '发送');
  }

  function setActiveChat(s) {
    var sid = s ? s.id : '';
    if (!s || sid !== state.chat.activeId) setChatSending(null);
    state.chat.msgSeq++;
    state.chat.historySeq++;
    state.chat.activeId = sid;
    state.chat.activeSession = s;
  }

  function selectChatSession(s) {
    setActiveChat(s);
    state.chat.older = false;
    state.chat.acknowledged = 0;
    $('chatOlder').hidden = true;
    $('chatOlder').disabled = false;
    state.chat.messages = [];
    state.chat.lastMsgId = 0;
    state.chat.renderedIds = {};
    clearPickImage();
    $('chatEmptyRoom').hidden = true;
    $('chatActiveRoom').hidden = false;
    $('chatLayout').classList.add('in-room');
    $('chatMsgs').textContent = '';
    renderChatRoomHead(s);
    renderChatSessions();
    if (!compactRoom.matches) setTimeout(function () { if (roomVisible(s.id)) $('chatInput').focus(); }, 30);
    return loadChatMessages(true);
  }

  function roomVisible(sid) {
    return state.authed && !document.hidden && state.view === 'chat' && sid && sid === state.chat.activeId &&
      !$('chatActiveRoom').hidden && (!compactRoom.matches || $('chatLayout').classList.contains('in-room'));
  }

  function confirmVisibleMessages() {
    var chat = state.chat, sid = chat.activeId;
    if (!roomVisible(sid) || !chat.lastMsgId || !chat.activeSession?.unreadAdmin) return;
    var box = $('chatMsgs');
    if (!box.clientHeight || box.scrollHeight - box.scrollTop - box.clientHeight > 30) return;
    // Do not clear unread history outside the page that was actually loaded.
    if (chat.older && chat.messages.filter(function (m) { return m.sender === 'user'; }).length < chat.activeSession.unreadAdmin) {
      $('chatOlder').textContent = '加载更早的未读消息';
      return;
    }
    var through = chat.lastMsgId;
    if (chat.acknowledged >= through) return;
    chat.acknowledged = through;
    var epoch = state.authEpoch;
    api('/api/chat/read', { method: 'POST', body: { sessionId: sid, throughId: through } }).then(function (j) {
      if (isCurrentLogin(epoch) && sid === chat.activeId && chat.acknowledged === through && !j.ok) chat.acknowledged = 0;
    });
  }

  async function loadOlderMessages() {
    var chat = state.chat, sid = chat.activeId;
    if (!roomVisible(sid) || !chat.older || !chat.messages.length) return;
    var seq = ++chat.historySeq;
    var btn = $('chatOlder');
    btn.disabled = true;
    var j = await api('/api/chat/messages?sessionId=' + encodeURIComponent(sid) + '&beforeId=' + chat.messages[0].id);
    if (chat.historySeq !== seq) return;
    btn.disabled = false;
    if (!j.ok) { toast(j.error || '历史消息加载失败'); return; }
    var box = $('chatMsgs'), height = box.scrollHeight, top = box.scrollTop;
    (j.messages || []).forEach(appendChatMessage);
    chat.older = !!j.more;
    btn.hidden = !chat.older;
    btn.textContent = '加载更早的消息';
    box.scrollTop = top + box.scrollHeight - height;
  }

  async function loadChatMessages(initial) {
    var chat = state.chat, sid = chat.activeId;
    if (!roomVisible(sid)) return false;
    var my = ++chat.msgSeq;
    var latest = !chat.lastMsgId;
    var q = '/api/chat/messages?sessionId=' + encodeURIComponent(sid) +
      (latest ? '&latest=1' : '&afterId=' + chat.lastMsgId);
    var j = await api(q);
    if (my !== chat.msgSeq || sid !== chat.activeId || !state.authed) return false;
    if (!j.ok) {
      if (j.status === 404) {
        setActiveChat(null);
        $('chatActiveRoom').hidden = true;
        $('chatEmptyRoom').hidden = false;
        $('chatLayout').classList.remove('in-room');
        loadChatSessions(true);
      } else if (initial) {
        $('chatMsgs').appendChild(el('p', 'cm-empty muted small center', j.error || '消息加载失败，正在重试…'));
      }
      return false;
    }
    if (j.session && JSON.stringify(chat.activeSession) !== JSON.stringify(j.session)) {
      chat.activeSession = j.session;
      renderChatRoomHead(j.session);
    }
    if (latest) {
      chat.older = !!j.more;
      $('chatOlder').hidden = !chat.older;
      $('chatOlder').textContent = '加载更早的消息';
    }
    var box = $('chatMsgs');
    var follow = latest || initial || box.scrollHeight - box.scrollTop - box.clientHeight < 120;
    var addedUserMsg = false;
    (j.messages || []).forEach(function (m) {
      if (appendChatMessage(m) && m.sender === 'user') addedUserMsg = true;
      // Only the ordered GET response advances the synchronization cursor.
      chat.lastMsgId = Math.max(chat.lastMsgId, m.id);
    });
    if (latest && !chat.messages.length && !box.querySelector('.cm-none')) {
      box.textContent = '';
      box.appendChild(el('p', 'muted small center cm-empty cm-none', '还没有消息'));
    } else if (j.messages?.length) {
      box.querySelector('.cm-empty')?.remove();
      if (follow) scrollChatBottom(true);
      if (!latest && addedUserMsg) playChime();
    }
    if (!latest && j.more && roomVisible(sid)) return loadChatMessages(false);
    if (roomVisible(sid)) requestAnimationFrame(confirmVisibleMessages);
    return true;
  }

  // 与后端 identifyPayload 一致，重选文件按实际发送的名称、类型和完整内容匹配。
  async function replyAttachmentId(file, name) {
    var hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    var hex = Array.from(new Uint8Array(hash), function (b) { return b.toString(16).padStart(2, '0'); }).join('');
    var type = (file.type || '').toLowerCase().split(';')[0].trim();
    return JSON.stringify([name, type, hex]);
  }

  function replyStatusMessage(pending) {
    if (pending.status === 'sending') return '这条回复仍在发送中，请稍候';
    if (pending.status === 'confirmed') return '这条回复已提交，请查看会话后再试';
    if (pending.status === 'failed') return '发送失败：' + pending.error;
    return '这条回复的发送结果未确认，请查看会话后重试';
  }

  async function sendChatReply() {
    var sid = state.chat.activeId;
    if (!state.authed || !sid || state.chat.sending) return;
    var epoch = state.authEpoch;
    var draft = $('chatInput').value;
    var text = draft.trim();
    var file = state.chat.pickFile;
    if (!text && !file) return;
    var replies = state.chat.pendingReplies;
    // 记录点击时的在途状态。保留原操作引用，即使摘要期间结算并移出集合也能读取结果。
    var candidates = new Map();
    for (var op of replies) {
      if (op.sid === sid && op.text === text) {
        candidates.set(op.attachmentId, { pending: op, wasInFlight: op.status === 'sending' });
      }
    }
    // 切走再返回同一会话时，旧摘要和旧响应都不能接管新的发送。
    var attempt = {};
    function ownsComposer() {
      return isCurrentLogin(epoch) && state.chat.activeId === sid &&
        state.chat.sending && state.chat.activeReply === attempt;
    }
    function stopSending(message) {
      setChatSending(null);
      toast(message);
    }
    setChatSending(attempt);
    var attachmentId = null;
    if (file) {
      var fileName = file.name || 'reply.png';
      try { attachmentId = await replyAttachmentId(file, fileName); }
      catch (e) {
        if (ownsComposer()) stopSending('无法校验附件，请重新选择后重试');
        return;
      }
      if (!ownsComposer()) return;
    }
    var match = candidates.get(attachmentId);
    if (match && match.wasInFlight) {
      return stopSending(replyStatusMessage(match.pending));
    }
    var pending = match && match.pending;
    var retry = !!pending;
    if (!pending) {
      // 不驱逐仍可能已投递的操作，满额时仍允许用原键重试。
      if (replies.size >= MAX_PENDING_REPLIES) return stopSending('待确认的回复过多，请先重试未确认的回复');
      pending = { sid: sid, text: text, attachmentId: attachmentId, key: crypto.randomUUID() };
      replies.add(pending);
    }
    pending.status = 'sending';
    var headers = { 'Idempotency-Key': pending.key };
    var j;
    if (file) {
      var fd = new FormData();
      fd.append('sessionId', sid);
      fd.append('body', text);
      fd.append('image', file, fileName);
      j = await api('/api/chat/reply', { headers: headers, method: 'POST', formData: fd });
    } else {
      j = await api('/api/chat/reply', { headers: headers, method: 'POST', body: { sessionId: sid, body: text } });
    }
    if (!isCurrentLogin(epoch)) return;
    // 先结算原操作，再判断是否仍拥有输入框。重试被拒不能证明上一次未投递。
    if (j.ok === true && j.status >= 200 && j.status < 300) {
      pending.status = 'confirmed';
    } else if (!retry && [400, 403, 404, 413, 415].indexOf(j.status) >= 0) {
      pending.status = 'failed';
      pending.error = j.error || 'HTTP ' + j.status;
    } else {
      pending.status = 'unknown';
    }
    if (pending.status !== 'unknown') replies.delete(pending);
    if (!ownsComposer()) return;
    if (pending.status !== 'confirmed') return stopSending(replyStatusMessage(pending));
    setChatSending(null);
    if ($('chatInput').value === draft) $('chatInput').value = '';
    if (state.chat.pickFile === file) clearPickImage();
    if (j.message) {
      var emp = $('chatMsgs').querySelector('.cm-empty');
      if (emp) emp.remove();
      appendChatMessage(j.message);
      scrollChatBottom(true);
    }
    loadChatMessages(false);
    loadChatSessions(true);
  }

  function startChatPolling() {
    stopChatPolling();
    if (!state.authed) return;
    var epoch = state.authEpoch;
    var generation = state.chat.pollGeneration;
    function polling() { return isCurrentLogin(epoch) && generation === state.chat.pollGeneration; }
    function tickSessions() {
      if (!polling()) return;
      var delay = document.hidden ? 30000 : state.view === 'chat' ? 3000 : 8000;
      state.chat.pollTimer = setTimeout(async function () {
        if (!$('refreshBtn').disabled) await loadChatSessions(true);
        tickSessions();
      }, delay);
    }
    function tickMsgs() {
      if (!polling()) return;
      var delay = document.hidden ? 6000 : 2200;
      state.chat.msgTimer = setTimeout(async function () {
        if (!$('refreshBtn').disabled && !document.hidden && state.view === 'chat' && state.chat.activeId) {
          await loadChatMessages(false);
        }
        tickMsgs();
      }, delay);
    }
    tickSessions();
    tickMsgs();
    if (!document.hidden) checkMaintenance();
  }

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && state.authed) {
      startChatPolling();
      loadChatSessions(!!state.chat.activeId);
      if (state.view === 'chat' && state.chat.activeId) loadChatMessages(false);
    }
  });

  /* ---------- 堆叠折线图（解析失败 / 解析记录） ---------- */
  function makeStackChart(boxId, legendId, words) {
    var lastByDay = null, lastOrder = [], raf = 0;
    function schedule() {
      if (!lastByDay) return;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(function () { draw(lastByDay, lastOrder); });
    }
    if (window.ResizeObserver) new ResizeObserver(schedule).observe($(boxId));
    else window.addEventListener('resize', schedule);
    function draw(byDay, order) {
      lastByDay = byDay; lastOrder = order || [];
      drawStack($(boxId), $(legendId), byDay, lastOrder, words);
    }
    return draw;
  }
  var WEEK = ['日', '一', '二', '三', '四', '五', '六'];
  function niceTicks(maxN) {
    var steps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000];
    var step = steps[steps.length - 1];
    for (var i = 0; i < steps.length; i++) if (maxN / steps[i] <= 4) { step = steps[i]; break; }
    var top = (Math.floor(maxN / step) + 1) * step;
    var out = []; for (var v = 0; v <= top; v += step) out.push(v);
    return out;
  }
  function drawStack(box, legend, byDay, order, words) {
    var W = Math.round(box.clientWidth), H = Math.round(box.clientHeight);
    if (!W || !H) return;
    box.textContent = '';
    var days = [];
    for (var i = 29; i >= 0; i--) {
      var d = dayCN(Date.now() - i * 86400000), rec = byDay[d] || { total: 0, sites: {} };
      var parts = [];
      order.forEach(function (k) { if (rec.sites && rec.sites[k]) parts.push({ site: k, n: rec.sites[k] }); });
      Object.keys(rec.sites || {}).forEach(function (k) { if (order.indexOf(k) < 0 && rec.sites[k]) parts.push({ site: k, n: rec.sites[k] }); });
      days.push({ day: d, n: rec.total || 0, parts: parts, today: i === 0 });
    }
    var sum = days.reduce(function (a, b) { return a + b.n; }, 0);
    var avg = sum / days.length;
    var maxVal = Math.max.apply(null, days.map(function (x) { return x.n; }));
    legend.textContent = '共 ' + sum + ' ' + words.unit + ' · 日均 ' + avg.toFixed(1);
    var ticks = niceTicks(maxVal);
    var top = ticks[ticks.length - 1];
    var L = 12 + String(top).length * 7, R = 18, T = 16, B = 26;
    var x0 = L + 8, x1 = W - R, plotH = H - T - B, baseY = H - B;
    var stepX = (x1 - x0) / Math.max(1, days.length - 1);
    var yOf = function (v) { return baseY - plotH * v / top; };
    var svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, width: W, height: H });
    var defs = svgEl('defs', {});
    var gid = box.id + '-grad';
    var lg = svgEl('linearGradient', { id: gid, x1: '0', y1: '0', x2: '0', y2: '1' });
    var stopColor = 'var(--danger)';
    lg.appendChild(svgEl('stop', { offset: '0%', 'stop-color': stopColor, 'stop-opacity': '0.26' }));
    lg.appendChild(svgEl('stop', { offset: '75%', 'stop-color': stopColor, 'stop-opacity': '0.05' }));
    lg.appendChild(svgEl('stop', { offset: '100%', 'stop-color': stopColor, 'stop-opacity': '0' }));
    defs.appendChild(lg); svg.appendChild(defs);
    ticks.forEach(function (v) {
      var y = Math.round(yOf(v)) + 0.5;
      svg.appendChild(svgEl('line', { x1: x0 - 4, x2: x1, y1: y, y2: y, class: 'grid' + (v === 0 ? ' base' : '') }));
      var t = svgEl('text', { x: L, y: y + 3.5, 'text-anchor': 'end', class: 'axis' });
      t.textContent = String(v); svg.appendChild(t);
    });
    if (avg > 0) {
      var avgY = Math.round(yOf(avg)) + 0.5;
      svg.appendChild(svgEl('line', { x1: x0, x2: x1, y1: avgY, y2: avgY, class: 'area-avg' }));
      var avgLbl = svgEl('text', { x: x1, y: avgY - 5, 'text-anchor': 'end', class: 'area-avg-lbl' });
      avgLbl.textContent = '日均 ' + avg.toFixed(1); svg.appendChild(avgLbl);
    }
    var pts = days.map(function (d, idx) {
      var cx = x0 + stepX * idx, cy = yOf(d.n);
      d.cx = cx; d.topY = cy;
      return { x: cx, y: cy };
    });
    var n = pts.length, m = [], tang = new Array(n);
    for (var j = 0; j < n - 1; j++) m[j] = (pts[j + 1].y - pts[j].y) / (pts[j + 1].x - pts[j].x);
    tang[0] = m[0]; tang[n - 1] = m[n - 2];
    for (var j2 = 1; j2 < n - 1; j2++) {
      if (m[j2 - 1] * m[j2] <= 0) tang[j2] = 0;
      else {
        var avgM = (m[j2 - 1] + m[j2]) / 2;
        var lim = 3 * Math.min(Math.abs(m[j2 - 1]), Math.abs(m[j2]));
        tang[j2] = Math.abs(avgM) > lim ? (avgM > 0 ? lim : -lim) : avgM;
      }
    }
    var lineD = 'M' + pts[0].x.toFixed(1) + ',' + pts[0].y.toFixed(1);
    for (var j3 = 0; j3 < n - 1; j3++) {
      var dx = pts[j3 + 1].x - pts[j3].x;
      var c1x = pts[j3].x + dx / 3, c1y = Math.min(baseY, Math.max(T, pts[j3].y + tang[j3] * dx / 3));
      var c2x = pts[j3 + 1].x - dx / 3, c2y = Math.min(baseY, Math.max(T, pts[j3 + 1].y - tang[j3 + 1] * dx / 3));
      lineD += ' C' + c1x.toFixed(1) + ',' + c1y.toFixed(1) + ' ' + c2x.toFixed(1) + ',' + c2y.toFixed(1) + ' ' + pts[j3 + 1].x.toFixed(1) + ',' + pts[j3 + 1].y.toFixed(1);
    }
    var areaD = 'M' + pts[0].x.toFixed(1) + ',' + baseY.toFixed(1) + ' L' + pts[0].x.toFixed(1) + ',' + pts[0].y.toFixed(1) + lineD.slice(lineD.indexOf(' ')) + ' L' + pts[n - 1].x.toFixed(1) + ',' + baseY.toFixed(1) + ' Z';
    svg.appendChild(svgEl('path', { d: areaD, fill: 'url(#' + gid + ')' }));
    svg.appendChild(svgEl('path', { d: lineD, class: 'area-line' }));
    var dotsG = svgEl('g', { class: 'dots' });
    days.forEach(function (d) {
      if ((maxVal > 0 && d.n === maxVal) || d.today) {
        dotsG.appendChild(svgEl('circle', { cx: d.cx.toFixed(1), cy: d.topY.toFixed(1), r: d.today ? '4' : '3.5', class: 'area-dot' + (d.n === maxVal && maxVal > 0 ? ' peak' : '') }));
      }
    });
    svg.appendChild(dotsG);
    var minGap = 48, kSteps = [1, 2, 3, 5, 7, 10, 15], k = 15;
    for (var s2 = 0; s2 < kSteps.length; s2++) if (kSteps[s2] * stepX >= minGap) { k = kSteps[s2]; break; }
    days.forEach(function (d, idx) {
      if ((days.length - 1 - idx) % k === 0) {
        var lt = svgEl('text', { x: d.cx, y: H - 6, 'text-anchor': 'middle', class: 'axis' + (d.today ? ' today' : '') });
        lt.textContent = d.today ? '今天' : d.day.slice(5).replace('-', '/'); svg.appendChild(lt);
      }
    });
    var guide = svgEl('line', { x1: 0, x2: 0, y1: T, y2: baseY, class: 'area-guide' });
    var halo = svgEl('circle', { cx: 0, cy: 0, r: 9, class: 'area-focus-halo' });
    var focusDot = svgEl('circle', { cx: 0, cy: 0, r: 4.5, class: 'area-focus' });
    svg.appendChild(guide); svg.appendChild(halo); svg.appendChild(focusDot);
    var hits = svgEl('g', { class: 'hits' });
    days.forEach(function (d, idx) {
      var hx = idx === 0 ? x0 - stepX / 2 : d.cx - stepX / 2;
      hits.appendChild(svgEl('rect', { x: hx, y: 0, width: stepX, height: H, class: 'hit', 'data-i': idx }));
    });
    svg.appendChild(hits);
    var tip = el('div', 'chart-tip'); tip.hidden = true;
    var cur = -1;
    function show(idx) {
      if (idx === cur) return; cur = idx;
      var d = days[idx];
      guide.setAttribute('x1', d.cx.toFixed(1)); guide.setAttribute('x2', d.cx.toFixed(1)); guide.classList.add('on');
      halo.setAttribute('cx', d.cx.toFixed(1)); halo.setAttribute('cy', d.topY.toFixed(1)); halo.classList.add('on');
      focusDot.setAttribute('cx', d.cx.toFixed(1)); focusDot.setAttribute('cy', d.topY.toFixed(1)); focusDot.classList.add('on');
      tip.textContent = '';
      var dt = new Date(d.day + 'T00:00:00Z');
      tip.appendChild(el('div', 'tip-date', (d.today ? '今天 · ' : '') + d.day.slice(5).replace('-', '月') + '日 周' + WEEK[dt.getUTCDay()]));
      tip.appendChild(el('div', 'tip-total', d.n ? '合计 ' + d.n + ' ' + words.unit : words.none));
      d.parts.slice().sort(function (a, b) { return b.n - a.n; }).forEach(function (pt) {
        var row = el('div', 'tip-row s-' + siteKey(pt.site));
        row.appendChild(el('span', 'tip-dot'));
        row.appendChild(el('span', 'tip-name', SITES[pt.site] || pt.site));
        row.appendChild(el('b', null, pt.n));
        tip.appendChild(row);
      });
      tip.hidden = false;
      var tw = tip.offsetWidth, th = tip.offsetHeight;
      tip.style.left = Math.round(Math.min(Math.max(d.cx - tw / 2, 0), W - tw)) + 'px';
      tip.style.top = Math.round(Math.max(d.topY - th - 12, 0)) + 'px';
    }
    function hide() { cur = -1; tip.hidden = true; guide.classList.remove('on'); halo.classList.remove('on'); focusDot.classList.remove('on'); }
    hits.addEventListener('pointerover', function (e) { var i = e.target.getAttribute && e.target.getAttribute('data-i'); if (i !== null) show(Number(i)); });
    hits.addEventListener('pointerdown', function (e) { var i = e.target.getAttribute && e.target.getAttribute('data-i'); if (i !== null) show(Number(i)); });
    svg.addEventListener('pointerleave', function (e) { if (e.pointerType === 'mouse') hide(); });
    box.appendChild(svg); box.appendChild(tip);
  }

  /* ---------- 解析失败（只读） ---------- */
  var pfChart = makeStackChart('pfChart', 'pfChartLegend', { unit: '次', none: '没有失败' });
  var VIEWS = ['chat', 'pf', 'pl', 'bl'];
  function setView(v, button) {
    if (VIEWS.indexOf(v) < 0) v = 'chat';
    if (phone.matches) window.scrollTo(0, 0);
    state.view = v;
    $('segView').querySelectorAll('button').forEach(function (x) { var on = x.getAttribute('data-v') === v; x.setAttribute('aria-checked', on ? 'true' : 'false'); x.setAttribute('aria-selected', on ? 'true' : 'false'); });
    $('chatView').hidden = v !== 'chat';
    $('pfView').hidden = v !== 'pf';
    $('plView').hidden = v !== 'pl';
    $('blView').hidden = v !== 'bl';
    var HASH = { pf: '#failures', pl: '#parses', bl: '#blocklist' };
    try { history.replaceState(null, '', HASH[v] || location.pathname); } catch (e) {}
    if (v === 'pf') { pfTitle(); if (state.pf) renderPf(state.pf); loadPf(); }
    else if (v === 'pl') { plTitle(); renderPlNav(); loadPl(true); loadPlStats(); }
    else if (v === 'bl') { $('pageTitle').textContent = '黑名单'; $('pageSub').textContent = '被拉黑的 IP / 设备在所有解析站都无法解析与发言（返回「访问受限」）'; renderPlNav(); loadBl(); }
    else { chatTitle(); renderChatNav(state.chat.summary); loadChatSessions(false); if (state.chat.activeId) loadChatMessages(false); }
    syncTabMotion(button);
  }
  function pfTitle() {
    var s = state.pfSite;
    setSectionTitle('解析失败', s);
    $('pageSub').textContent = s ? '只看「' + (SITES[s] || s) + '」解析站的失败记录' : '各解析站解析失败的自动记录';
  }
  function setPfSite(s) {
    state.pfSite = s; pfTitle();
    document.querySelectorAll('.nav-item').forEach(function (b) { b.setAttribute('aria-current', b.getAttribute('data-site') === s ? 'true' : 'false'); });
    loadPf();
  }
  function renderPfKpisLoading() {
    var k = $('pfKpis'); k.textContent = '';
    ['今日失败', '近 7 天', '近 30 天', '失败最多'].forEach(function (x) { k.appendChild(kpi(x, null, '', 'alert')); });
  }
  async function loadPf() {
    var my = ++state.pfSeq;
    if (!state.pf) renderPfKpisLoading();
    var q = '/api/failures?days=' + state.pfRange + (state.pfSite ? '&site=' + encodeURIComponent(state.pfSite) : '');
    var j = await api(q);
    if (my !== state.pfSeq) return;
    if (!j.ok) {
      if (j.status !== 401) { var b = $('pfSamples'); b.textContent = ''; b.appendChild(stateBox('error', '加载失败', j.error || '请稍后重试', '重试', loadPf)); }
      return;
    }
    state.pf = j;
    if (state.view === 'pf') renderPf(j);
    return true;
  }
  function renderPf(j) {
    if (j.siteNames) SITES = j.siteNames;
    var all = j.sites || [];
    var sel = state.pfSite ? all.filter(function (x) { return x.site === state.pfSite; }) : all;
    var sum = function (k) { return sel.reduce(function (a, x) { return a + (x[k] || 0); }, 0); };
    var worst = all.filter(function (x) { return x.n30 > 0; })[0];
    var k = $('pfKpis'); k.textContent = '';
    k.appendChild(kpi('今日失败', sum('today'), '北京时间 ' + dayCN(Date.now()).slice(5).replace('-', '/'), 'alert'));
    k.appendChild(kpi('近 7 天', sum('n7'), '日均 ' + (sum('n7') / 7).toFixed(1), 'trend'));
    k.appendChild(kpi('近 30 天', sum('n30'), (state.pfSite ? '' : all.filter(function (x) { return x.n30; }).length + ' 个平台有失败'), 'layers'));
    k.appendChild(kpi('失败最多', worst ? worst.label : '—', worst ? '30 天 ' + worst.n30 + ' 次' : '最近 30 天没有失败', 'alert'));
    renderPfNav(j);
    var byDay = {}; (j.days || []).forEach(function (d) { byDay[d.day] = d; });
    pfChart(byDay, all.map(function (x) { return x.site; }));
    var dist = $('pfDist'); dist.textContent = '';
    var key = state.pfRange === 7 ? 'n7' : 'n30';
    var rows = all.filter(function (x) { return x[key] > 0 || PF_SITES.indexOf(x.site) < 6; });
    var max = Math.max.apply(null, [1].concat(rows.map(function (x) { return x[key]; })));
    rows.forEach(function (x) {
      var r = el('button', 'dist-row s-' + siteKey(x.site) + (state.pfSite && state.pfSite !== x.site ? ' dim' : '')); r.type = 'button';
      r.title = x.label + '：近 7 天 ' + x.n7 + ' 次，近 30 天 ' + x.n30 + ' 次';
      r.appendChild(el('span', null, x.label));
      var bar = el('span', 'dist-bar'); var f = el('i'); f.style.width = (x[key] ? Math.max(3, Math.round(x[key] / max * 100)) : 0) + '%'; bar.appendChild(f);
      r.appendChild(bar); r.appendChild(el('b', null, x[key]));
      r.addEventListener('click', function () { setPfSite(state.pfSite === x.site ? '' : x.site); });
      dist.appendChild(r);
    });
    var rb = $('pfReasons'); rb.textContent = '';
    $('pfReasonNote').textContent = '近 ' + j.range + ' 天 · 共 ' + (j.total || 0) + ' 次';
    if (!j.reasons || !j.reasons.length) rb.appendChild(el('p', 'muted small', '近 ' + j.range + ' 天没有解析失败'));
    else {
      var rmax = j.reasons[0].n;
      j.reasons.forEach(function (x) {
        var r = el('div', 'dist-row reason'); r.title = x.label + '：' + x.n + ' 次';
        r.appendChild(el('span', null, PF_REASON_LABEL[x.code] || x.label));
        var bar = el('span', 'dist-bar'); var f = el('i'); f.style.width = Math.max(3, Math.round(x.n / rmax * 100)) + '%'; bar.appendChild(f);
        r.appendChild(bar); r.appendChild(el('b', null, x.n));
        rb.appendChild(r);
      });
    }
    var mb = $('pfMsgs'); mb.textContent = '';
    if (!j.msgs || !j.msgs.length) mb.appendChild(el('li', 'muted small empty', '暂无'));
    (j.msgs || []).forEach(function (x) {
      var li = el('li'); li.appendChild(el('span', 'pf-msg', x.msg)); li.appendChild(el('b', null, x.n)); li.title = x.msg; mb.appendChild(li);
    });
    var box = $('pfSamples'); box.textContent = '';
    var smp = j.samples || [];
    $('pfSampleNote').textContent = smp.length ? '最近 ' + smp.length + ' 条' : '';
    if (!smp.length) { box.appendChild(stateBox('empty', '没有失败记录', state.pfSite ? '这个平台近 ' + j.range + ' 天没有解析失败' : '近 ' + j.range + ' 天各解析站都没有解析失败')); return; }
    var FIRST = 10;
    smp.slice(0, FIRST).forEach(function (x) { box.appendChild(pfRow(x)); });
    if (smp.length > FIRST) {
      var mw = el('div', 'more'); var mbtn = el('button', 'btn ghost', '显示全部 ' + smp.length + ' 条'); mbtn.type = 'button';
      mbtn.addEventListener('click', function () { mw.remove(); smp.slice(FIRST).forEach(function (x) { box.appendChild(pfRow(x)); }); });
      mw.appendChild(mbtn); box.appendChild(mw);
    }
  }
  var PF_REASON_LABEL = { timeout: '超时', upstream_http: '上游接口报错', upstream_quota: '上游额度 / 限流', no_media: '没找到视频', network: '网络错误', bad_upstream: '上游返回格式异常', config: '站点配置缺失', exception: '程序异常', other: '其他' };
  function pfRow(x) {
    var r = el('div', 'pf-row s-' + siteKey(x.site));
    var head = el('div', 'pf-head');
    head.appendChild(el('span', 'chip site', x.siteLabel || SITES[x.site] || x.site));
    head.appendChild(el('span', 'chip kind', PF_REASON_LABEL[x.code] || x.code));
    var codes = [];
    if (x.up) codes.push('上游 HTTP ' + x.up);
    if (x.st) codes.push('本站返回 ' + x.st);
    if (codes.length) head.appendChild(el('span', 'pf-code', codes.join(' · ')));
    var tm = el('span', 'fb-time');
    if (x.t) { tm.appendChild(el('b', null, fmtRel(x.t))); tm.appendChild(document.createTextNode(' · ' + fmtAbs(x.t))); tm.title = '北京时间 ' + fmtAbs(x.t); }
    head.appendChild(tm);
    r.appendChild(head);
    if (x.msg) r.appendChild(el('div', 'pf-err', x.msg));
    var lk = el('div', 'fb-link'); lk.appendChild(icon('link'));
    var ls = el('span', null, x.url || '（没有识别到链接）'); ls.title = x.url || ''; lk.appendChild(ls);
    if (x.url) {
      var cp = el('button', 'copy'); cp.type = 'button'; cp.title = '复制链接'; cp.setAttribute('aria-label', '复制失败的链接'); cp.appendChild(icon('copy'));
      cp.addEventListener('click', function () { copyText(x.url, '已复制链接'); });
      lk.appendChild(cp);
    }
    r.appendChild(lk);
    return r;
  }
  function renderPfNav(j) {
    if (state.view !== 'pf') return;
    var nav = $('siteNav'); nav.textContent = '';
    nav.appendChild(el('div', 'nav-label', '平台 · 近 30 天失败'));
    var total = (j.sites || []).reduce(function (a, x) { return a + x.n30; }, 0);
    [{ site: '', label: '全部平台', n30: total }].concat(j.sites || []).forEach(function (s) {
      var b = el('button', 'nav-item ' + (s.site ? 's-' + siteKey(s.site) : 's-all')); b.type = 'button';
      b.setAttribute('data-site', s.site);
      b.setAttribute('aria-current', state.pfSite === s.site ? 'true' : 'false');
      b.appendChild(el('span', 'dot'));
      b.appendChild(el('span', 'name', s.label || SITES[s.site] || s.site));
      b.appendChild(el('span', 'count', s.n30));
      b.addEventListener('click', function () { setPfSite(s.site); });
      nav.appendChild(b);
    });
  }
  // 登录或切换到洛茜时预加载。只有用户点选的最后一个页签会播放。
  var tabMotion, tabClick = 0;
  var allowTabMotion = matchMedia('(prefers-reduced-motion: no-preference) and (forced-colors: none)');
  async function syncTabMotion(button) {
    var click = ++tabClick;
    var enabled = state.authed && allowTabMotion.matches && document.documentElement.dataset.skin === 'rossi';
    try {
      if (!tabMotion) {
        // WebKit 会等待动态导入。预加载推迟到 load，用户点击则立即响应。
        if (!enabled || (!button && document.readyState !== 'complete')) return;
        tabMotion = import('./rossi/tab-motion.js?v=1').then(function (mod) { return mod.prepareTabs(); });
      }
      var play = await tabMotion;
      if (click === tabClick) play(enabled ? button : null);
    } catch (e) {
      // 动画资源加载失败时保留静态图标，不影响切页。
      tabMotion = null;
    }
  }
  window.addEventListener('load', function () { if (!tabMotion) syncTabMotion(); });
  document.addEventListener('change', function (event) {
    if (event.target.name === 'skin') syncTabMotion();
  });
  if (allowTabMotion.addEventListener) allowTabMotion.addEventListener('change', function () { syncTabMotion(); });
  seg('segView', setView);
  seg('segPfRange', function (v) { state.pfRange = v === '7' ? 7 : 30; loadPf(); });

  /* ---------- 解析记录 / 黑名单（D1） ---------- */
  var plStatsSeq = 0, plStats = null;
  function renderPlStats(j) {
    var days = j.days || [], last7 = days.slice(-7);
    var sum = function (xs, key) { return xs.reduce(function (a, x) { return a + (x[key] || 0); }, 0); };
    var total = sum(days, 'total'), fails = sum(days, 'fail');
    var k = $('plKpis'); k.textContent = '';
    k.appendChild(kpi('今日解析', days.length ? days[days.length - 1].total : 0, '北京时间', 'today'));
    k.appendChild(kpi('近 7 天', sum(last7, 'total'), '日均 ' + (sum(last7, 'total') / 7).toFixed(1), 'trend'));
    k.appendChild(kpi('近 30 天', total, '成功 ' + (total - fails) + ' 次', 'layers'));
    k.appendChild(kpi('成功率', total ? ((total - fails) * 100 / total).toFixed(1) + '%' : '—', '近 30 天', 'check'));
    var dist = $('plDist'); dist.textContent = '';
    var sites = j.sites || [], max = sites.length ? sites[0].n : 1;
    if (!sites.length) dist.appendChild(el('p', 'muted small', '暂无解析记录'));
    sites.forEach(function (x) {
      var row = el('button', 'dist-row s-' + siteKey(x.site)); row.type = 'button';
      row.appendChild(el('span', null, x.label));
      var bar = el('span', 'dist-bar'), fill = el('i'); fill.style.width = Math.max(3, x.n / max * 100) + '%'; bar.appendChild(fill); row.appendChild(bar);
      row.appendChild(el('b', null, x.n));
      if (PF_SITES.indexOf(x.site) >= 0) row.addEventListener('click', function () { setPlFilter('site', x.site); });
      dist.appendChild(row);
    });
    drawPlChart();
  }
  function drawPlChart() {
    if (!plStats) return;
    var box = $('plChart'), days = plStats.days.slice(-Number($('plRange').value)), w = box.clientWidth, h = box.clientHeight;
    if (!w || !h || !days.length) return;
    box.textContent = '';
    var total = days.reduce(function (a, d) { return a + d.total; }, 0);
    $('plChartLegend').textContent = '共 ' + total + ' 次';
    var ticks = niceTicks(Math.max.apply(null, days.map(function (d) { return d.total; })));
    var top = ticks[ticks.length - 1], l = 38, right = w - 14, y0 = 12, bottom = h - 26;
    var X = function (i) { return l + i * (right - l) / Math.max(days.length - 1, 1); };
    var Y = function (n) { return bottom - n / top * (bottom - y0); };
    var svg = svgEl('svg', { viewBox: '0 0 ' + w + ' ' + h, width: w, height: h });
    ticks.forEach(function (n) {
      svg.appendChild(svgEl('line', { x1: l, x2: right, y1: Y(n), y2: Y(n), class: 'grid' }));
      var t = svgEl('text', { x: l - 7, y: Y(n) + 4, 'text-anchor': 'end', class: 'axis' }); t.textContent = n; svg.appendChild(t);
    });
    var line = function (key) { return days.map(function (d, i) { return (i ? ' L' : 'M') + X(i) + ',' + Y(d[key]); }).join(''); };
    svg.appendChild(svgEl('path', { d: line('total') + ' L' + X(days.length - 1) + ',' + bottom + ' L' + X(0) + ',' + bottom + ' Z', class: 'pl-area' }));
    svg.appendChild(svgEl('path', { d: line('total'), class: 'pl-line' }));
    svg.appendChild(svgEl('path', { d: line('fail'), class: 'pl-line pl-fail' }));
    days.forEach(function (d, i) {
      if (i === 0 || i === days.length - 1 || (days.length === 30 && i % 7 === 0 && right - X(i) > 46 && X(i) - l > 46)) {
        var t = svgEl('text', { x: X(i), y: h - 5, 'text-anchor': i === 0 ? 'start' : i === days.length - 1 ? 'end' : 'middle', class: 'axis' });
        t.textContent = i === days.length - 1 ? '今天' : d.day.slice(5).replace('-', '/'); svg.appendChild(t);
      }
      var hit = svgEl('circle', { cx: X(i), cy: Y(d.total), r: 8, fill: 'transparent', tabindex: 0 });
      var title = svgEl('title', {}); title.textContent = d.day + '：解析 ' + d.total + ' 次，失败 ' + d.fail + ' 次'; hit.appendChild(title); svg.appendChild(hit);
    });
    box.appendChild(svg);
  }
  if (window.ResizeObserver) new ResizeObserver(drawPlChart).observe($('plChart'));
  else window.addEventListener('resize', drawPlChart);
  $('plRange').addEventListener('change', drawPlChart);
  var qualitySeq = 0;
  var mediaNames=Object.assign({},SITES,{alljiexi:'综合解析',doubao:'豆包',bilibilitest:'B站 · 测试站',bizhanjiexi:'B站 · 备用站',douyinjiexibykele:'抖音 · 备用站'});
  function showMediaAlerts(items) {
    var panel=$('mediaAlerts'),badge=$('alertBadge');
    panel.textContent='';
    badge.hidden=!items.length;badge.textContent=items.length ? String(items.length) : '';
    var desc={failure:'失败率偏高',latency:'超过 8 秒的请求占一半以上',volume:'上游调用量激增',spend:'积分消耗激增'};
    var labels={task:'下载任务',rf_media:'RedFox 媒体接口',rf_detail:'RedFox 详情接口',tt_rapid:'RapidAPI 解析',tt_tikwm:'TikWM 解析',tt_page:'页面解析',xhs_detail:'笔记详情',xhs_media:'笔记媒体',xhs_image_detail:'图文详情',xhs_image_media:'图文媒体',parsed:'解析',refreshed:'刷新',rapid:'RapidAPI',tikwm:'TikWM'};
    items.forEach(function(r){
      var at=new Date(r.slot*300000+28800000).toISOString().slice(11,16);
      var note=r.reason==='failure'?r.affected+' / '+r.n+' 次失败':r.n+' 次请求';
      panel.appendChild(el('div','',at+'　'+(mediaNames[r.site]||r.site)+' · '+(labels[r.route]||r.route)+'　'+desc[r.reason]+'（'+note+'）'));
    });
  }
  function showCosts(costs,today) {
    var box=$('costTable');box.textContent='';
    if(Number.isInteger(today)){
      $('invoiceDate').min=new Date((today-29)*86400000).toISOString().slice(0,10);
      $('invoiceDate').max=new Date((today-1)*86400000).toISOString().slice(0,10);
    }
    if(!costs.length){box.textContent='暂时没有可核对的调用或账单。';return;}
    var grid=el('table'),head=el('thead'),row=el('tr'),body=el('tbody');
    ['站点','新任务成功','RedFox 调用','待核调用','已确认积分','每次成功积分','账单天数'].forEach(function(x){row.appendChild(el('th','',x));});
    head.appendChild(row);grid.appendChild(head);
    costs.forEach(function(c){
      var tr=el('tr');
      var confirmed=c.unpriced && !c.micros && !c.manualDays && c.calls===c.unpriced ? '待核对':c.micros/1000000;
      var avg=c.unpriced || !c.success || (!c.calls && !c.manualDays) ? '—':+(c.micros/1000000/c.success).toFixed(6);
      [mediaNames[c.site]||c.site,c.success,c.calls,c.unpriced,confirmed,avg,c.manualDays].forEach(function(v,i){tr.appendChild(el(i?'td':'th','',v));});
      body.appendChild(tr);
    });
    grid.appendChild(body);box.appendChild(grid);
  }
  $('invoiceForm').addEventListener('submit',async function(event){
    event.preventDefault();
    var epoch=state.authEpoch;
    var values={site:$('invoiceSite').value,date:$('invoiceDate').value,points:$('invoicePoints').value.trim()};
    if(!state.authed || !window.confirm('核对 '+mediaNames[values.site]+' '+values.date+' 的账单为 '+values.points+' 积分？同日旧合计将被替换。'))return;
    var res=await api('/api/quality-invoice',{method:'POST',body:values});
    if(epoch!==state.authEpoch || !state.authed)return;
    $('invoiceStatus').textContent=res.ok?'已保存。请选择包含该日期的统计范围查看。':res.error||'账单保存失败。';
    if(res.ok){$('invoicePoints').value='';loadQuality();}
  });
  window.setInterval?.(function(){
    if(!state.authed || document.hidden)return;
    checkMaintenance();
    if ($('refreshBtn').disabled) return;
    if(state.view==='pl')loadQuality(true);
    else {
      var epoch=state.authEpoch;
      api('/api/quality?days=1').then(function(d){if(state.authed && state.authEpoch===epoch && d.ok) showMediaAlerts(d.alerts||[]);});
    }
  },60000);
  $('qualityDays').addEventListener('change', loadQuality);
  async function loadQuality(quiet) {
    var seq = ++qualitySeq, epoch = state.authEpoch;
    var table = $('qualityTable'), summary = $('qualitySummary');
    if(quiet!==true){ table.textContent = '';summary.textContent = '正在加载…'; }
    var data = await api('/api/quality?days=' + $('qualityDays').value);
    if (seq !== qualitySeq || epoch !== state.authEpoch || !state.authed) return;
    if (!data.ok || !Array.isArray(data.rows)) { summary.textContent = '暂时无法读取下载统计，请刷新重试。'; return; }
    showMediaAlerts(data.alerts||[]);showCosts(data.costs||[],data.today);
    var scrollX=table.scrollLeft;
    table.textContent='';
    if (!data.rows.length) { summary.textContent = '所选时间内还没有下载或上游调用记录。'; return true; }
    var sites = Object.create(null);
    var names = Object.assign({}, SITES, {alljiexi:'综合解析', doubao:'豆包', bilibilitest:'B站 · 测试站', bizhanjiexi:'B站 · 备用站', douyinjiexibykele:'抖音 · 备用站'});
    var totals = {ready:0,failed:0,calls:0,blocked:0,reuse:0};
    data.rows.forEach(function(r) {
      var site = sites[r.site] || (sites[r.site] = Object.create(null));
      site[r.kind] = r.n;
      if (r.kind === 'ready') site.duration = r.ms;
    });
    var grid = el('table'), head = el('thead'), header = el('tr'), body = el('tbody');
    ['站点','任务就绪率','任务就绪 / 失败','任务取消','写入磁盘','刷新成功','媒体就绪率','就绪 / 失败','平均就绪','补传','转交 / 取消','保存 / 分享','复用 / 合并','RedFox','RapidAPI','TikWM','拦截','保护异常'].forEach(function(t) { header.appendChild(el('th','',t)); });
    head.appendChild(header); grid.appendChild(head);
    function pair(a,b) { return (a || 0) + ' / ' + (b || 0); }
    Object.keys(sites).sort(function(a,b) { return (sites[b].failed || 0) - (sites[a].failed || 0); }).forEach(function(k) {
      var s = sites[k], n = (s.ready || 0) + (s.failed || 0);
      var blocked = (s.duplicate || 0) + (s.backoff || 0);
      totals.ready += s.ready || 0; totals.failed += s.failed || 0;
      totals.calls += (s.redfox || 0) + (s.rapid || 0) + (s.tikwm || 0);
      totals.blocked += blocked; totals.reuse += (s.reuse || 0) + (s.joined || 0);
      var row = el('tr');
      var jobs=(s.task_ready||0)+(s.task_failed||0);
      [names[k] || k, jobs ? (100*(s.task_ready||0)/jobs).toFixed(1)+'%' : '—',pair(s.task_ready,s.task_failed),s.task_cancel||0,s.disk_done||0,s.renewed||0,n ? (100*(s.ready || 0)/n).toFixed(1)+'%' : '—', pair(s.ready,s.failed),
        s.ready ? (s.duration/1000/s.ready).toFixed(1)+' 秒' : '—', s.retry || 0, pair(s.native,s.cancel),
        pair(s.save,s.share),pair(s.reuse,s.joined),s.redfox || 0,s.rapid || 0,s.tikwm || 0,blocked,s.guard_error || 0]
        .forEach(function(v,i){ row.appendChild(el(i ? 'td' : 'th','',v)); });
      body.appendChild(row);
    });
    summary.textContent = '媒体就绪 ' + totals.ready + ' 次　失败 ' + totals.failed + ' 次　复用或合并 ' + totals.reuse + ' 次　上游调用 ' + totals.calls + ' 次　服务端拦截 ' + totals.blocked + ' 次';
    grid.appendChild(body); table.appendChild(grid);table.scrollLeft=scrollX;
    return true;
  }
  async function loadPlStats() {
    var quality = loadQuality();
    var seq = ++plStatsSeq;
    plStats = null; $('plChart').textContent = ''; $('plChartLegend').textContent = '加载中…'; $('plDist').textContent = '';
    $('plKpis').textContent = ''; ['今日解析', '近 7 天', '近 30 天', '成功率'].forEach(function (x) { $('plKpis').appendChild(kpi(x, null, '', 'trend')); });
    var j = await api('/api/parse-stats' + (state.pl.site ? '?site=' + encodeURIComponent(state.pl.site) : ''));
    if (seq !== plStatsSeq) return;
    if (!j.ok) { $('plChartLegend').textContent = j.status === 401 ? '' : '统计加载失败，请刷新重试'; return; }
    plStats = j; renderPlStats(j);
    return quality;
  }
  function plTitle() {
    var s = state.pl.site;
    setSectionTitle('解析记录', s);
    $('pageSub').textContent = '谁解析了什么：链接、结果、IP、归属地、设备 ID 与指纹（只记有效链接，保留 30 天）';
  }
  function renderPlNav() {
    var nav = $('siteNav'); nav.textContent = '';
    if (state.view === 'bl') { nav.appendChild(el('div', 'nav-label', '黑名单对所有解析站生效')); return; }
    nav.appendChild(el('div', 'nav-label', '解析站'));
    [''].concat(PF_SITES).forEach(function (k) {
      var b = el('button', 'nav-item ' + (k ? 's-' + siteKey(k) : 's-all')); b.type = 'button';
      b.setAttribute('aria-current', state.pl.site === k ? 'true' : 'false');
      b.appendChild(el('span', 'dot')); b.appendChild(el('span', 'name', k ? (SITES[k] || k) : '全部站点'));
      b.addEventListener('click', function () { setPlFilter('site', k); });
      nav.appendChild(b);
    });
  }
  function setPlFilter(k, v) {
    if (k === 'site') { state.pl.site = v; $('plSite').value = v; renderPlNav(); plTitle(); loadPlStats(); }
    if (k === 'ip') $('plIp').value = v;
    if (k === 'device') $('plDev').value = v;
    if (k === 'fp') $('plFp').value = v;
    loadPl(true);
  }
  function plQuery() {
    var p = new URLSearchParams();
    if (state.pl.site) p.set('site', state.pl.site);
    if (state.pl.result) p.set('result', state.pl.result);
    if ($('plIp').value.trim()) p.set('ip', $('plIp').value.trim());
    if ($('plDev').value.trim()) p.set('device', $('plDev').value.trim());
    if ($('plFp').value.trim()) p.set('fp', $('plFp').value.trim());
    if ($('plFrom').value) p.set('from', $('plFrom').value);
    if ($('plTo').value) p.set('to', $('plTo').value);
    p.set('limit', '50');
    if (state.pl.cursor) p.set('before', String(state.pl.cursor));
    return '/api/parses?' + p.toString();
  }
  async function loadPl(reset) {
    var my = ++state.pl.seq;
    if (reset) { state.pl.cursor = null; $('plList').textContent = ''; $('plState').textContent = ''; $('plList').appendChild(skeletons()); $('plMore').hidden = true; }
    $('plMore').disabled = true;
    var j = await api(plQuery());
    if (my !== state.pl.seq) return;
    $('plMore').disabled = false;
    if (reset) $('plList').textContent = '';
    if (!j.ok) {
      if (j.status !== 401) $('plList').appendChild(stateBox('error', '加载失败', j.error || '请稍后重试', '重试', function () { loadPl(true); }));
      return;
    }
    if (j.siteNames) SITES = j.siteNames;
    j.items.forEach(function (x) { $('plList').appendChild(plRow(x)); });
    state.pl.cursor = j.cursor;
    $('plMore').hidden = !j.more;
    if (!$('plList').querySelector('.pl-row')) {
      var filtered = state.pl.site || state.pl.result || $('plIp').value.trim() || $('plDev').value.trim() || $('plFp').value.trim() || $('plFrom').value || $('plTo').value;
      $('plList').appendChild(stateBox('empty', filtered ? '没有匹配的解析记录' : '还没有解析记录', filtered ? '换个筛选条件试试' : '用户在各解析站解析后会出现在这里', filtered ? '清除筛选' : '', clearPl));
    }
    return true;
  }
  function clearPl() {
    ['plIp', 'plDev', 'plFp', 'plFrom', 'plTo'].forEach(function (id) { $(id).value = ''; });
    state.pl.result = ''; $('segPlResult').querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-checked', x.getAttribute('data-v') === '' ? 'true' : 'false'); });
    setPlFilter('site', '');
  }
  function shortDev(d) { return d ? d.slice(0, 8) + '…' + d.slice(-4) : ''; }
  var BL_NAMES = { ip: ' IP', device: '设备', fp: '设备指纹' };
  async function doBlock(type, value, note, label) {
    var title = '拉黑这个' + (BL_NAMES[type] || '') + '？';
    var text = label + ' 将无法在任何解析站解析、下载和发言（返回「访问受限」），最多 1 分钟后生效，可以在「黑名单」里解除。';
    if (type === 'fp') {
      var st = await api('/api/fp-stats?fp=' + encodeURIComponent(value));
      if (st.status === 401) return false;
      title = '拉黑这个设备指纹？可能误伤其他人';
      text = '同型号手机、同版本浏览器常常算出一模一样的指纹，拉黑指纹可能把用同款设备的其他用户一起拦掉。' +
        (st.ok ? '这个指纹最近 30 天出现在 ' + st.ips + ' 个不同 IP、' + st.devices + ' 个设备 ID 上（共 ' + st.n + ' 次解析）。' : '（没能查到这个指纹的使用情况：' + (st.error || '') + '）') +
        (st.ok && st.ips > 1 ? '超过 1 个 IP，很可能不止一个人在用，建议改为拉黑 IP 或设备 ID。' : '') +
        '确定拉黑的话，' + text;
    }
    if (!(await confirmBox(title, text, type === 'fp' ? '仍然拉黑指纹' : '拉黑'))) return false;
    var j = await api('/api/block', { method: 'POST', body: { type: type, value: value, note: note } });
    if (!j.ok) { if (j.status !== 401) toast('拉黑失败：' + (j.error || '')); return false; }
    toast('已拉黑 ' + j.value);
    return true;
  }
  async function doUnblock(type, value) {
    var j = await api('/api/unblock', { method: 'POST', body: { type: type, value: value } });
    if (!j.ok) { if (j.status !== 401) toast('解除失败：' + (j.error || '')); return false; }
    toast('已解除 ' + value);
    return true;
  }
  var MEDIA_LABEL = { video: '视频', image: '图片', images: '图集', mix: '图文', audio: '音频', live: '实况' };
  function safeHttp(u) { return /^https?:\/\//i.test(String(u || '')) ? String(u) : ''; }
  function plThumbPh(x, text) {
    var ph = el('span', 'pl-ph');
    ph.appendChild(icon(x.media === 'video' || x.media === 'live' ? 'play' : x.media ? 'image' : 'file'));
    ph.appendChild(el('span', 'pl-ph-t', text));
    return ph;
  }
  function plThumb(x) {
    var href = safeHttp(x.url);
    var box = el(href ? 'a' : 'span', 'pl-thumb');
    if (href) { box.href = href; box.target = '_blank'; box.rel = 'noopener noreferrer'; box.title = '新标签打开原链接'; }
    box.setAttribute('aria-label', (x.title || '原链接') + '（新标签打开）');
    var kind = MEDIA_LABEL[x.media] || '';
    var cover = /^https:\/\//i.test(String(x.cover || '')) ? x.cover : '';
    if (cover) {
      var img = document.createElement('img');
      img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
      img.referrerPolicy = 'no-referrer'; img.setAttribute('referrerpolicy', 'no-referrer');
      img.addEventListener('error', function () { img.remove(); var kb = box.querySelector('.pl-kind'); if (kb) kb.remove(); box.classList.add('empty'); box.appendChild(plThumbPh(x, kind ? kind + ' · 封面失效' : '封面失效')); }, { once: true });
      img.src = cover; box.appendChild(img);
    } else {
      box.classList.add('empty');
      box.appendChild(plThumbPh(x, kind || (x.ok ? '无封面' : '解析失败')));
    }
    if (kind && cover) box.appendChild(el('span', 'pl-kind', kind));
    return box;
  }
  function plTitleLink(x) {
    var href = safeHttp(x.url);
    var text = x.title || (x.ok ? '（无标题）' : '（解析失败，无标题）');
    var t = el(href ? 'a' : 'span', 'pl-title' + (x.title ? '' : ' empty'), text);
    if (href) { t.href = href; t.target = '_blank'; t.rel = 'noopener noreferrer'; }
    t.title = x.title || href || '';
    return t;
  }
  function plRow(x) {
    var r = el('div', 'pl-row s-' + siteKey(x.site));
    r.appendChild(plThumb(x));
    var main = el('div', 'pl-main');
    var head = el('div', 'pf-head');
    head.appendChild(el('span', 'chip site', x.siteLabel || SITES[x.site] || x.site));
    head.appendChild(el('span', 'chip ' + (x.ok ? 'res-ok' : 'res-fail'), x.ok ? '成功' : '失败' + (x.status ? ' · ' + x.status : '')));
    if (x.ipBlocked || x.deviceBlocked || x.fpBlocked) head.appendChild(el('span', 'chip res-block', '已拉黑'));
    var tm = el('span', 'fb-time');
    if (x.ts) { tm.appendChild(el('b', null, fmtRel(x.ts))); tm.appendChild(document.createTextNode(' · ' + fmtAbs(x.ts))); tm.title = '北京时间 ' + fmtAbs(x.ts); }
    head.appendChild(tm);
    main.appendChild(head);
    main.appendChild(plTitleLink(x));
    r.appendChild(main);
    var rest = el('div', 'pl-rest');
    var lk = el('div', 'fb-link'); lk.appendChild(icon('link'));
    var ls = el('span', null, x.url || '（没有识别到链接）'); ls.title = x.url || ''; lk.appendChild(ls);
    if (x.url) {
      var cp = el('button', 'copy'); cp.type = 'button'; cp.title = '复制链接'; cp.setAttribute('aria-label', '复制链接'); cp.appendChild(icon('copy'));
      cp.addEventListener('click', function () { copyText(x.url, '已复制链接'); });
      lk.appendChild(cp);
    }
    rest.appendChild(lk);
    if (!x.ok && x.reason) rest.appendChild(el('div', 'pf-err', x.reason));
    var foot = el('div', 'fb-foot');
    var meta = el('div', 'meta');
    var geo = [x.country, x.region, x.city].filter(Boolean).join(' · ');
    if (x.ip) {
      var ipb = el('button', 'meta-link'); ipb.type = 'button'; ipb.title = '只看这个 IP';
      ipb.appendChild(icon('pin')); ipb.appendChild(el('span', null, x.ip + (geo ? '  ' + geo : '')));
      ipb.addEventListener('click', function () { setPlFilter('ip', x.ip); });
      meta.appendChild(ipb);
    } else if (geo) meta.appendChild(metaItem('pin', geo, '归属地'));
    if (x.device) {
      var db = el('button', 'meta-link'); db.type = 'button'; db.title = '设备 ID：' + x.device + '（点击只看这个设备）';
      db.appendChild(icon('hash')); db.appendChild(el('span', null, '设备 ' + shortDev(x.device)));
      db.addEventListener('click', function () { setPlFilter('device', x.device); });
      meta.appendChild(db);
    } else meta.appendChild(metaItem('hash', '无设备 ID', '旧版页面或非浏览器请求，没有带设备 ID'));
    if (x.fp) {
      var fb = el('button', 'meta-link'); fb.type = 'button'; fb.title = '设备指纹：' + x.fp + '（点击只看这个指纹）';
      fb.appendChild(icon('hash')); fb.appendChild(el('span', null, '指纹 ' + x.fp.slice(0, 8)));
      fb.addEventListener('click', function () { setPlFilter('fp', x.fp); });
      meta.appendChild(fb);
    }
    if (x.ua) meta.appendChild(metaItem('globe', x.ua.slice(0, 60) + (x.ua.length > 60 ? '…' : ''), x.ua));
    foot.appendChild(meta);
    var acts = el('div', 'fb-actions');
    function blockBtn(type, value, blocked, text, label) {
      var b = el('button', 'act-btn' + (blocked ? ' on' : ' danger')); b.type = 'button';
      b.textContent = blocked ? '已拉黑' + text : '拉黑' + text;
      b.title = blocked ? '点击解除拉黑' : '拉黑这个' + text;
      b.addEventListener('click', async function () {
        b.disabled = true;
        var ok = blocked ? await doUnblock(type, value) : await doBlock(type, value, '从解析记录拉黑（' + (x.siteLabel || x.site) + ' ' + fmtAbs(x.ts) + '）', label);
        b.disabled = false;
        if (ok) loadPl(true);
      });
      return b;
    }
    if (x.ipBlockValue) acts.appendChild(blockBtn('ip', x.ipBlockValue, x.ipBlocked, ' IP', x.ipBlockValue));
    if (x.device) acts.appendChild(blockBtn('device', x.device, x.deviceBlocked, '设备', '设备 ' + x.device));
    if (x.fp) acts.appendChild(blockBtn('fp', x.fp, x.fpBlocked, '指纹', '设备指纹 ' + x.fp));
    foot.appendChild(acts);
    rest.appendChild(foot);
    r.appendChild(rest);
    return r;
  }
  var blSeq = 0;
  async function loadBl() {
    var epoch = state.authEpoch, seq = ++blSeq;
    var box = $('blList'); box.textContent = ''; box.appendChild(skeletons());
    var j = await api('/api/blocklist');
    if (!isCurrentLogin(epoch) || seq !== blSeq) return false;
    box.textContent = '';
    if (!j.ok) { if (j.status !== 401) box.appendChild(stateBox('error', '加载失败', j.error || '请稍后重试', '重试', loadBl)); return; }
    $('blCount').textContent = j.items.length ? '共 ' + j.items.length + ' 个' : '';
    if (!j.items.length) { box.appendChild(stateBox('empty', '黑名单是空的', '在「解析记录」或「在线对话」里拉黑，或在上面手动添加')); return true; }
    j.items.forEach(function (x) {
      var r = el('div', 'pl-row bl-item');
      var head = el('div', 'pf-head');
      head.appendChild(el('span', 'chip kind', x.type === 'ip' ? 'IP' : x.type === 'fp' ? '指纹' : '设备'));
      head.appendChild(el('span', 'bl-val', x.value));
      var tm = el('span', 'fb-time'); if (x.createdAt) { tm.appendChild(el('b', null, fmtRel(x.createdAt))); tm.appendChild(document.createTextNode(' · ' + fmtAbs(x.createdAt))); }
      head.appendChild(tm);
      r.appendChild(head);
      var foot = el('div', 'fb-foot');
      var meta = el('div', 'meta'); meta.appendChild(el('span', null, x.note || '（没有备注）')); foot.appendChild(meta);
      var acts = el('div', 'fb-actions');
      var see = el('button', 'act-btn'); see.type = 'button'; see.textContent = '看记录';
      see.addEventListener('click', function () {
        $('plIp').value = x.type === 'ip' && x.value.indexOf('/64') < 0 ? x.value : ''; $('plDev').value = x.type === 'device' ? x.value : ''; $('plFp').value = x.type === 'fp' ? x.value : '';
        setView('pl');
      });
      if (!(x.type === 'ip' && x.value.indexOf('/64') >= 0)) acts.appendChild(see);
      var un = el('button', 'act-btn'); un.type = 'button'; un.textContent = '解除拉黑';
      un.addEventListener('click', async function () {
        if (!(await confirmBox('解除拉黑？', x.value + ' 最多 1 分钟后可以重新解析和发言。', '解除'))) return;
        un.disabled = true; var ok = await doUnblock(x.type, x.value); un.disabled = false; if (ok) loadBl();
      });
      acts.appendChild(un);
      foot.appendChild(acts); r.appendChild(foot);
      box.appendChild(r);
    });
    return true;
  }

  /* ---------- 初始化事件 ---------- */
  (function initChatUI() {
    $('chatPrev').addEventListener('click', function () { loadChatSessions(false, Math.max(0, state.chat.offset - sessionPageSize)); });
    $('chatNext').addEventListener('click', function () { loadChatSessions(false, state.chat.offset + sessionPageSize); });
    $('chatOlder').addEventListener('click', loadOlderMessages);
    $('chatMsgs').addEventListener('scroll', confirmVisibleMessages, { passive: true });
    $('chatSearchIco').appendChild(icon('search'));
    $('chatEmptyIco').appendChild(icon('chat'));
    $('chatBackBtn').appendChild(icon('back'));
    $('chatDeleteBtn').appendChild(icon('trash'));
    $('chatImgBtn').appendChild(icon('image'));
    paintSoundBtn();

    $('cleanupRetry').addEventListener('click', async function () {
      this.disabled = true;
      try {
        var result = await api('/api/chat/cleanup-retry', { method: 'POST', body: { retry: true } });
        toast(result.ok ? '已清理 ' + result.files + ' 项，失败 ' + result.fileErrors + ' 项' : result.error);
        await checkMaintenance(true);
      } finally { this.disabled = false; }
    });
    $('chatSoundBtn').addEventListener('click', function () {
      state.chat.sound = !state.chat.sound;
      try { localStorage.setItem('af_chat_sound', state.chat.sound ? '1' : '0'); } catch (e) {}
      paintSoundBtn();
      if (state.chat.sound) playChime();
    });

    var PET_LABELS = { 'idle.webp': '待机动画', 'interact.webp': '点击互动', 'happy.webp': '开心/回复' };
    async function loadPetStatus(openAfter) {
      var epoch = state.authEpoch;
      var j = await api('/api/pet/status');
      if (!isCurrentLogin(epoch)) return false;
      if (!j.ok) {
        if (openAfter) toast(j.error || '素材加载失败');
        return false;
      }
      var missing = (j.files || []).filter(function (f) { return !f.exists; }).length;
      $('petMgrBtn').textContent = missing ? '桌宠素材（缺 ' + missing + ' 个）' : '桌宠素材 ✓';
      $('petMgrBtn').prepend(icon('paw'));
      if (openAfter) $('petModal').hidden = false;
      if ($('petModal').hidden) return true;
      var box = $('petSlots');
      var version = JSON.stringify(j.files);
      if (box.getAttribute('data-version') === version) return true;
      box.setAttribute('data-version', version);
      var previous = Array.from(box.querySelectorAll('img'));
      box.textContent = '';
      (j.files || []).forEach(function (f) {
        var card = el('div', 'pet-slot' + (f.exists ? ' ok' : ''));
        var thumb = el('div', 'pet-slot-thumb');
        if (f.exists) {
          var key = JSON.stringify(f);
          var img = previous.find(function (node) { return node.dataset.file === key; });
          if (!img) {
            img = el('img');
            img.dataset.file = key;
            img.alt = f.name;
            img.onerror = function () { img.dataset.file = ''; box.removeAttribute('data-version'); };
            img.src = '/api/pet/preview?name=' + encodeURIComponent(f.name);
          }
          thumb.appendChild(img);
        } else {
          thumb.appendChild(el('span', 'muted small', '未上传'));
        }
        card.appendChild(thumb);
        card.appendChild(el('strong', null, PET_LABELS[f.name] || f.name));
        card.appendChild(el('span', 'muted small', f.name + (f.exists ? ' · ' + Math.max(1, Math.round(f.size / 1024)) + ' KB' : '')));
        box.appendChild(card);
      });
      return true;
    }
    $('petMgrBtn').addEventListener('click', function () { loadPetStatus(true); });
    $('petModalClose').addEventListener('click', function () { $('petModal').hidden = true; });
    $('petModal').addEventListener('click', function (e) { if (e.target === $('petModal')) $('petModal').hidden = true; });
    $('petUploadBtn').addEventListener('click', function () { $('petUploadInput').click(); });
    $('petUploadInput').addEventListener('change', async function () {
      var fs = $('petUploadInput').files;
      if (!fs || !fs.length) return;
      var fd = new FormData();
      for (var i = 0; i < fs.length; i++) fd.append('files', fs[i], fs[i].name);
      $('petUploadBtn').disabled = true;
      $('petUploadBtn').textContent = '上传中…';
      var j = await api('/api/pet/upload', { method: 'POST', formData: fd });
      $('petUploadBtn').disabled = false;
      $('petUploadBtn').textContent = '选择 WebP 上传';
      $('petUploadInput').value = '';
      if (!j.ok) { if (j.status !== 401) toast('上传失败：' + (j.error || '')); return; }
      toast('已上传 ' + (j.uploaded || []).map(function (x) { return x.name; }).join('、'));
      loadPetStatus(false);
    });
    state._loadPetStatus = loadPetStatus;
    seg('segChatStatus', function (v) { state.chat.status = v; loadChatSessions(false); });
    var cqTimer;
    $('chatQ').addEventListener('input', function () { clearTimeout(cqTimer); cqTimer = setTimeout(function () { loadChatSessions(false); }, 300); });
    $('chatQ').addEventListener('keydown', function (e) { if (e.key === 'Enter') { clearTimeout(cqTimer); loadChatSessions(false); } });

    $('chatBackBtn').addEventListener('click', function () {
      $('chatLayout').classList.remove('in-room');
      setActiveChat(null);
      $('chatActiveRoom').hidden = true;
      $('chatEmptyRoom').hidden = false;
      renderChatSessions();
    });

    $('chatForm').addEventListener('submit', function (e) { e.preventDefault(); sendChatReply(); });
    $('chatInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendChatReply(); }
    });
    $('chatInput').addEventListener('paste', function (e) {
      var items = (e.clipboardData && e.clipboardData.items) || [];
      for (var i = 0; i < items.length; i++) {
        if (items[i].kind === 'file' && items[i].type && items[i].type.indexOf('image/') === 0) {
          var f = items[i].getAsFile();
          if (f) { setPickImage(f); e.preventDefault(); break; }
        }
      }
    });
    $('chatImgBtn').addEventListener('click', function () { $('chatImgInput').click(); });
    $('chatImgInput').addEventListener('change', function () {
      if ($('chatImgInput').files && $('chatImgInput').files[0]) setPickImage($('chatImgInput').files[0]);
    });
    $('chatPickClear').addEventListener('click', clearPickImage);

    $('chatCopyAllBtn').addEventListener('click', async function () {
      var s = state.chat.activeSession, epoch = state.authEpoch;
      if (!s) return;
      this.disabled = true;
      try {
        var messages = state.chat.messages.slice();
        var more = state.chat.older;
        while (more && messages.length) {
          var page = await api('/api/chat/messages?sessionId=' + encodeURIComponent(s.id) + '&beforeId=' + messages[0].id);
          if (!isCurrentLogin(epoch) || !roomVisible(s.id)) return;
          if (!page.ok || !page.messages.length) { toast('历史消息读取失败，请重试'); return; }
          messages = page.messages.concat(messages);
          more = page.more;
        }
        copyText(chatTranscriptText(s, messages), '已复制整段对话');
      } finally { this.disabled = false; }
    });

    $('chatLookParsesBtn').addEventListener('click', function () {
      var s = state.chat.activeSession;
      if (!s) return;
      $('plIp').value = s.ip || '';
      $('plDev').value = '';
      $('plFp').value = '';
      state.pl.site = PF_SITES.indexOf(s.site) >= 0 ? s.site : '';
      $('plSite').value = state.pl.site;
      setView('pl');
    });

    $('chatBlockIpBtn').addEventListener('click', async function () {
      var s = state.chat.activeSession;
      if (!s || !s.ipBlockValue) return;
      await doBlock('ip', s.ipBlockValue, '从在线对话拉黑（' + (s.siteLabel || s.site) + ' ' + s.id + '）', s.ipBlockValue);
    });

    $('chatToggleStatusBtn').addEventListener('click', async function () {
      var s = state.chat.activeSession;
      if (!s) return;
      var want = s.status === 'closed' ? 'open' : 'closed';
      var j = await api('/api/chat/status', { method: 'POST', body: { sessionId: s.id, status: want } });
      if (!j.ok) { if (j.status !== 401) toast('操作失败：' + (j.error || '')); return; }
      s.status = want;
      renderChatRoomHead(s);
      toast(want === 'closed' ? '已结束这段对话' : '已重新打开对话');
      loadChatSessions(true);
    });

    $('chatDeleteBtn').addEventListener('click', async function () {
      var s = state.chat.activeSession;
      if (!s) return;
      if (!(await confirmBox('删除这段对话？', '聊天记录和相关截图会一并永久删除，无法恢复。', '删除'))) return;
      var j = await api('/api/chat/session', { method: 'DELETE', body: { sessionId: s.id } });
      if (!j.ok) { if (j.status !== 401) toast('删除失败：' + (j.error || '')); return; }
      setActiveChat(null);
      $('chatActiveRoom').hidden = true;
      $('chatEmptyRoom').hidden = false;
      $('chatLayout').classList.remove('in-room');
      toast('已删除对话' + (j.files ? '（含 ' + j.files + ' 张图片）' : ''));
      loadChatSessions(false);
    });
  })();

  (function initPl() {
    PF_SITES.forEach(function (k) { var o = el('option', null, SITES[k] || k); o.value = k; $('plSite').appendChild(o); });
    $('plSite').addEventListener('change', function () { setPlFilter('site', $('plSite').value); });
    seg('segPlResult', function (v) { state.pl.result = v; loadPl(true); });
    var t;
    ['plIp', 'plDev', 'plFp'].forEach(function (id) {
      $(id).addEventListener('input', function () { clearTimeout(t); t = setTimeout(function () { loadPl(true); }, 400); });
      $(id).addEventListener('keydown', function (e) { if (e.key === 'Enter') { clearTimeout(t); loadPl(true); } });
    });
    ['plFrom', 'plTo'].forEach(function (id) { $(id).addEventListener('change', function () { loadPl(true); }); });
    $('plClear').addEventListener('click', clearPl);
    $('plMore').addEventListener('click', function () { loadPl(false); });
    $('blForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      var type = $('blType').value, v = $('blValue').value.trim();
      if (!v) { toast('请填写要拉黑的 ' + ({ ip: 'IP', device: '设备 ID', fp: '设备指纹' }[type] || '')); return; }
      if (await doBlock(type, v, $('blNote').value.trim(), v)) { $('blValue').value = ''; $('blNote').value = ''; loadBl(); }
    });
  })();

  async function reloadAll() {
    var tasks = [loadChatSessions(false), loadBalance(), state._loadPetStatus(false)];
    if (state.view === 'chat' && state.chat.activeId) tasks.push(loadChatMessages(false));
    if (state.view === 'pf') tasks.push(loadPf());
    if (state.view === 'pl') tasks.push(loadPl(true), loadPlStats());
    if (state.view === 'bl') tasks.push(loadBl());
    var results = await Promise.allSettled(tasks);
    return results.every(function (r) { return r.status === 'fulfilled' && r.value === true; });
  }

  $('refreshBtn').appendChild(icon('refresh'));
  $('refreshBtn').addEventListener('click', async function () {
    var epoch = state.authEpoch, view = state.view;
    this.disabled = true;
    this.setAttribute('aria-busy', 'true');
    try {
      var ok = await reloadAll();
      if (isCurrentLogin(epoch) && view === state.view) toast(ok ? '已刷新' : '部分数据未能刷新，请重试');
    } finally {
      this.disabled = false;
      this.removeAttribute('aria-busy');
    }
  });
  $('balanceRefreshBtn').appendChild(icon('refresh'));
  $('balanceRefreshBtn').addEventListener('click', function () { loadBalance(); });
  $('logoutBtnM').appendChild(icon('logout'));
  $('logoutBtnM').addEventListener('click', logout);
  var lb = $('logoutBtn'); lb.appendChild(icon('logout')); lb.appendChild(el('span', null, '退出登录')); lb.addEventListener('click', logout);

  function enterDashboard() {
    showApp();
    var view = { '#failures': 'pf', '#parses': 'pl', '#blocklist': 'bl' }[location.hash] || 'chat';
    setView(view);
    if (view !== 'chat') loadChatSessions(true);
    loadBalance();
    state._loadPetStatus(false);
    startChatPolling();
  }

  $('startupRetry').addEventListener('click', function () { location.reload(); });
  api('/api/me').then(function (j) {
    if (!j.ok) {
      $('startupText').textContent = j.error || '连接后台失败';
      $('startupRetry').hidden = false;
      return;
    }
    $('startup').hidden = true;
    if (j.admin) enterDashboard();
    else showLogin(j.configured === false ? '本站还没配置管理密码' : '');
  });
})();
