  // A page supplies its canonical request input before starting verification.
  // Object identity is the generation, including two submissions of identical text.
  let version = 0, active, displayed, dispatching, recent, recovery, recoveryButton, message;
  const inputBox = () => document.getElementById?.('urlInput') || document.getElementById?.('linkInput') || document.getElementById?.('input');
  const parseButton = () => document.getElementById?.('parseBtn') || document.getElementById?.('btnParse') || document.getElementById?.('goBtn');
  const day = time => Math.floor((time + 28800000) / 86400000);
  const midnight = time => (day(time) + 1) * 86400000 - 28800000;
  const clock = () => ({wall:Date.now(), mono:window.performance?.now()});
  function remaining({start, ttl}) {
    const now = clock(), elapsed = now.wall - start.wall;
    const mono = start.mono == null ? elapsed : now.mono - start.mono;
    // Sleep can pause performance.now(). A clock correction must never extend a lease.
    if (day(now.wall) !== day(start.wall) || elapsed < 0 || mono < 0 || Math.abs(elapsed-mono) > 2000) return 0;
    return ttl - Math.max(elapsed, mono);
  }
  function forgetResult() {
    clearTimeout(recent?.timer);
    recent = undefined;
  }
  function hideRecovery() {
    recoveryButton?.remove();
    recoveryButton = undefined;
  }
  function clearRecovery() {
    clearTimeout(recovery?.timer);
    recovery = undefined;
    hideRecovery();
  }
  function explain(text) {
    message?.remove();
    message = undefined;
    if (!text) return;
    message = document.createElement('span');
    message.setAttribute('role','status');
    message.textContent = text;
    parseButton()?.after(message);
  }
  function edited() {
    explain();
    version++;
    displayed = active = undefined;
    forgetResult();
    clearRecovery();
  }
  function matches(task) {
    return task.version === version && task.raw === inputBox()?.value;
  }
  function recheck() {
    if (recent?.ttl !== undefined && !(remaining(recent) > 0)) forgetResult();
    if (recovery && (!matches(recovery.owner) || !(remaining(recovery) > 0))) clearRecovery();
  }
  inputBox()?.addEventListener?.('input', edited);
  document.addEventListener?.('visibilitychange', recheck);
  window.addEventListener('pageshow', recheck);
  window.addEventListener('focus', recheck);
  window.addEventListener('pagehide', edited);

  // Only the synchronous click/submit handler can take this intent. After that
  // the verification callback holds its own operation, never a global flag.
  function offer(ticket) {
    recheck();
    const button = parseButton();
    if (!ticket || recovery !== ticket || recoveryButton || !button) return;
    const notice = recoveryButton = document.createElement('button');
    notice.className = 'btn';
    notice.type = 'button';
    notice.textContent = '下载地址失效，刷新原任务（一次免扣本站次数）';
    notice.onclick = () => {
      recheck();
      if (window.JxParseFetch?.begin !== begin || recoveryButton !== notice || recovery !== ticket ||
          active || dispatching || button.disabled) return;
      dispatching = ticket;
      try {
        current?.dismiss();
        button.click();
      } finally {
        dispatching = undefined;
      }
    };
    button.after(notice);
  }
  function begin(input) {
    recheck();
    const ticket = dispatching;
    if (active || (ticket && (ticket !== recovery || ticket.owner.input !== input))) return null;
    explain();
    const snapshot = Object.freeze({raw:inputBox()?.value, input, version});
    const task = {snapshot, ticket, state:'unsent'};
    active = task;
    displayed = undefined;
    if (ticket) recoveryButton.disabled = true;
    else if (!recent || recovery?.owner.input !== input) clearRecovery();
    const current = () => {
      recheck();
      return active === task && matches(task.snapshot) && (!ticket || task.started || ticket === recovery);
    };
    return {
      renewing: !!ticket,
      current,
      fetch(url, init) { return parseFetch(url, init, task); },
      finish() {
        if (active !== task) return;
        active = undefined;
        if (task.accepted && matches(snapshot)) displayed = snapshot;
        recheck();
        if (ticket && ticket === recovery && ['unsent','unconsumed'].includes(task.state)) {
          displayed = ticket.owner;
          offer(ticket);
          if (recoveryButton) recoveryButton.disabled = false;
        } else if (ticket && task.state !== 'consumed') {
          explain((task.state === 'unknown' ? '无法确认刷新凭据是否已使用。' : '本次刷新已取消或过期。') +
            '点击“开始解析”将按普通解析计次。');
        }
      }
    };
  }

  // Capture before any read, probe or file picker. Old transfers cannot mutate
  // the cache or recovery UI of a different parse, even for the same link.
  function download() {
    const owner = displayed;
    return result => {
      if (!owner || owner !== displayed || !matches(owner)) return;
      if (result === 'offered') return !!recoveryButton;
      if (result !== 'ready') forgetResult();
      if (result === 'expired') offer(recovery);
      if (result === 'ready') hideRecovery();
    };
  }
  function statusHint(task) {
    const button=parseButton();
    if(!button)return ()=>{};
    const tip=document.createElement('span');
    tip.setAttribute('role','status');
    const first=setTimeout(()=>{if (active !== task) return; tip.textContent='正在等待视频源响应，请勿重复提交。';button.after(tip);},5500);
    const second=setTimeout(()=>{tip.textContent='本次解析耗时较长，超时后会自动结束。';},18000);
    return ()=>{clearTimeout(first);clearTimeout(second);tip.remove();};
  }
  function waitForResult(promise, signal) {
    if (!signal) return promise;
    return new Promise((resolve,reject) => {
      const abort = () => reject(signal.reason || new DOMException('Aborted','AbortError'));
      if (signal.aborted) return abort();
      signal.addEventListener('abort',abort,{once:true});
      promise.then(resolve,reject).finally(() => signal.removeEventListener('abort',abort));
    });
  }
  function retain(ticket) {
    const left = remaining(ticket);
    if (!(left > 0)) return;
    recovery = ticket;
    ticket.timer = setTimeout(() => { if (recovery === ticket) clearRecovery(); }, left);
  }
  function issue(response, entry, owner) {
    const id = response.headers.get('X-Jx-Renew');
    const server = Number(response.headers.get('X-Jx-Server-Time'));
    const valid = Number(response.headers.get('X-Jx-Valid-For'));
    if (!id || !Number.isSafeInteger(server) || server <= 0 || day(server) !== day(entry.start.wall) ||
        !Number.isSafeInteger(valid) || valid <= 0) return;
    // Anchor the whole server allowance at request start, charging even the
    // outbound leg, server work and body read against the remaining lifetime.
    const ttl = Math.min(3600000, valid, midnight(server)-server) - 2000;
    retain({id, owner, key:entry.key, start:entry.start, ttl});
  }
  async function readParseBody(response) {
    if (!/application\/json/i.test(response.headers.get('content-type') || '') ||
        Number(response.headers.get('content-length')) > 262144) return null;
    const reader = response.clone().body?.getReader();
    if (!reader) return null;
    let raw = '', size = 0;
    const decoder = new TextDecoder();
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 262144) { reader.cancel().catch(() => {}); return null; }
      raw += decoder.decode(value,{stream:true});
    }
    raw += decoder.decode();
    return raw;
  }
  async function parseFetch(url, init = {}, task) {
    const method = init.method || 'GET';
    const input = method === 'POST' ? JSON.parse(init.body).url :
      new URL(url, location.href).searchParams.get('url');
    const key = JSON.stringify([method,url,input]);
    const ticket = task?.ticket;
    recheck();
    if (init.signal?.aborted || active !== task || (task && (!matches(task.snapshot) || task.snapshot.input !== input ||
        task.state !== 'unsent' || task.started)) || (ticket && (ticket !== recovery || ticket.key !== key))) {
      throw init.signal?.reason || new Error('原任务已变更或过期，本次解析已取消');
    }
    if (task) task.started = true;
    const previous = recent;
    if (!ticket && previous && previous.key === key && !previous.signal?.aborted) {
      const reuse = !!previous.ttl;
      const raw = await waitForResult(previous.result,init.signal);
      if (!raw || recent !== previous || !(remaining(previous) > 0) || (task && (active !== task || !matches(task.snapshot)))) {
        throw new Error('上次解析没有可复用的结果，请重试');
      }
      if (task) {
        task.accepted = true;
        if (recovery) recovery.owner = task.snapshot;
      }
      report(reuse ? 'reuse' : 'joined');
      return new Response(raw,{headers:{'Content-Type':'application/json','X-Jx-Reuse':'1'}});
    }
    forgetResult();
    const headers = {...init.headers, 'X-Jx-Task':'1'};
    const hide = statusHint(task);
    let finish, saved;
    const entry = recent = {key, signal:init.signal, start:clock(), result:new Promise(resolve => { finish = resolve; })};
    try {
      if (ticket) {
        if (!(remaining(ticket) > 0)) throw new Error('刷新凭据已过期，本次刷新已取消');
        headers['X-Jx-Renew'] = ticket.id;
        task.state = 'unknown';
      }
      clearRecovery();
      const response = await fetch(url,{...init,headers,redirect:'error'});
      const refreshed = response.headers.get('X-Jx-Refreshed') === '1';
      if (ticket) {
        if (refreshed) {
          task.state = 'consumed';
          report('renewed');
        } else {
          // Only the verification gate can assert non-consumption. No retry
          // on ambiguous storage, upstream, transport or protocol failures.
          if (!response.ok && response.headers.get('X-Jx-Renew-State') === 'unconsumed' &&
              !response.headers.has('X-Jx-Renew') && !response.headers.has('X-Jx-Refreshed')) {
            // Keep the original response for the site's error UI. A truncated
            // reply or timeout still leaves the operation in the unknown state.
            const rejection = await readParseBody(response).then(JSON.parse).catch(() => null);
            if (rejection && (rejection.error || rejection.msg) && active === task &&
                matches(task.snapshot) && !init.signal?.aborted) {
              task.state = 'unconsumed';
              retain(ticket);
            }
          }
          return response;
        }
      }
      if (response.status !== 200) return response;
      try {
        const raw = await readParseBody(response);
        if (!raw) return response;
        const j = JSON.parse(raw);
        const good = j && !j.error && !j.receipt && !j.client_fallback &&
          (j.ok === true || ([0,200].includes(j.code) && j.data && j.msg !== 'empty') ||
           (j.ok === undefined && Array.isArray(j.items) && j.items.length));
        if (good && recent === entry && !init.signal?.aborted && (!task || (active === task && matches(task.snapshot)))) {
          if (task) task.accepted = true;
          const server = Number(response.headers.get('X-Jx-Server-Time')) || entry.start.wall;
          entry.ttl = day(server) === day(entry.start.wall)
            ? Math.min(65000, midnight(server) - server, midnight(entry.start.wall) - entry.start.wall) : 0;
          const left = remaining(entry);
          if (left > 0) {
            saved = raw;
            entry.timer = setTimeout(() => { if (recent === entry) forgetResult(); }, left);
            if (task && !ticket && !refreshed) issue(response, entry, task.snapshot);
          }
        }
      } catch { /* Keep the original response for site-specific error handling. */ }
      return response;
    } finally {
      hide();
      if (!saved && recent === entry) forgetResult();
      finish(saved);
    }
  }
  captureDownload = download;
  window.JxParseFetch = Object.assign(parseFetch, {begin, edited, download, invalidate:forgetResult});
