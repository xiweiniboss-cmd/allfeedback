  // Explicit opt-in. Video chunks are staged only in the
  // user's origin. The IndexedDB key hashes the entire URL; no URL is stored.
  const diskPart = 4 * 1024 * 1024;
  const diskLife = 86400000;
  function canStream() {
    return typeof window.showSaveFilePicker === 'function' && window.isSecureContext &&
      typeof indexedDB !== 'undefined' && typeof navigator.locks?.request === 'function';
  }
  function diskDB() {
    return new Promise((resolve,reject)=>{
      const open=indexedDB.open('jx-transfer-v1',1);
      open.onupgradeneeded=()=>{
        open.result.createObjectStore('meta');
        open.result.createObjectStore('data');
      };
      open.onsuccess=()=>resolve(open.result);
      open.onerror=()=>reject(open.error);
    });
  }
  function diskTxn(db,mode,act) {
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(['meta','data'],mode);
      const result=act(tx.objectStore('meta'),tx.objectStore('data'));
      tx.oncomplete=()=>resolve(result?.result);
      tx.onabort=()=>reject(tx.error);
    });
  }
  const eraseDisk=(db,key)=>diskTxn(db,'readwrite',(m,d)=>{
    m.delete(key);
    d.delete(IDBKeyRange.bound([key,0],[key,Number.MAX_SAFE_INTEGER]));
  });
  async function diskKey(href) {
    const u=new URL(href,location.href);
    u.hash='';
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(u.href));
    return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
  }
  async function sweepDisk() {
    let db;
    try {
      if(!canStream() || !indexedDB.databases || !(await indexedDB.databases()).some(x=>x.name==='jx-transfer-v1'))return;
      db=await diskDB();
      const keys=await diskTxn(db,'readonly',m=>m.getAllKeys());
      for(const key of keys) await navigator.locks.request('jx:'+key,{ifAvailable:true},async lock=>{
        if(!lock) return;
        const m=await diskTxn(db,'readonly',table=>table.get(key));
        if(m && m.until<=Date.now()) await eraseDisk(db,key);
      });
    } catch {} finally {db?.close();}
  }
  if(canStream()) {
    if(window.requestIdleCallback) window.requestIdleCallback(sweepDisk, {timeout:10000});
    else setTimeout(sweepDisk, 5000);
  }
  async function streamFile(href,handle,signal,onProgress,notify) {
    let lastPaint = -Infinity;
    const key=await diskKey(href);
    return navigator.locks.request('jx:'+key,{ifAvailable:true},async lock=>{
      if(!lock) throw new Error('同一文件正在其他标签页下载');
      const db=await diskDB();
      let writer;
      try {
        let meta=await diskTxn(db,'readonly',m=>m.get(key));
        if(meta?.until<=Date.now()){await eraseDisk(db,key);meta=null;}
        let offset=meta?.bytes||0;
        let failures=0;
        // Validate the previous version even if staging had already finished.
        let validated=false;
        while(!validated || offset<meta.total) {
          signal.throwIfAborted();
          const pos=meta && offset===meta.total ? 0 : offset;
          const end=meta ? Math.min(meta.total-1,pos+diskPart-1) : diskPart-1;
          const ctrl=new AbortController();
          const stop=()=>ctrl.abort();
          signal.addEventListener('abort',stop,{once:true});
          const timer=setTimeout(stop,45000);
          let res;
          try {
            const headers={Range:'bytes='+pos+'-'+end};
            if(meta)headers['If-Range']=meta.tag;
            res=await fetch(href,{signal:ctrl.signal,headers,credentials:'same-origin',referrerPolicy:'no-referrer',cache:'no-store'});
            const tag=res.headers.get('etag'),mime=(res.headers.get('content-type')||'').split(';')[0].toLowerCase();
            const range=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(res.headers.get('content-range')||'');
            const total=Number(range?.[3]);
            const same=meta && meta.tag===tag && meta.total===total && meta.mime===mime && meta.target===await diskKey(res.url||href);
            if([401,403,410].includes(res.status)) {
              if (!signal.aborted) notify?.('expired');
              throw new Error('下载链接已过期，请刷新解析结果');
            }
            if(res.status>=500)throw new TypeError('视频源暂不可用');
            if(res.status!==206 || !strong(tag) || !range || !Number.isSafeInteger(total) || total<1024 ||
               Number(range[1])!==pos || Number(range[2])!==Math.min(total-1,end) ||
               !/^(video\/|application\/(?:octet-stream|mp4)$|binary\/octet-stream$)/.test(mime) ||
               !/^identity$/i.test(res.headers.get('content-encoding')||'identity') || (meta && !same)) {
              if(meta && (res.status===200 || res.status===206))await eraseDisk(db,key);
              throw new Error(meta?'文件版本或分段已变化，请重新开始':'视频源不支持安全续传，请使用浏览器下载');
            }
            if(offset===total){ validated=true; break; }
            const size=Number(range[2])-pos+1;
            const reader=res.body.getReader();
            const part=new Uint8Array(size);
            let n=0;
            try {
              while(true) {
                const chunk=await reader.read();
                if(chunk.done)break;
                if(n+chunk.value.length>size)throw new Error('分段长度超出范围');
                part.set(chunk.value,n);n+=chunk.value.length;
                const now = Date.now();
                if (now-lastPaint >= 80 || pos+n === total) {
                  lastPaint = now;
                  onProgress(pos+n,total);
                }
              }
            } finally {reader.cancel().catch(()=>{});}
            if(n!==size)throw new TypeError('连接中断');
            if(!pos && /^\s*[<{\[]/.test(new TextDecoder().decode(part.subarray(0,64))))throw new Error('返回的不是视频');
            const next={bytes:pos+size,total,tag,mime,target:await diskKey(res.url||href),until:Date.now()+diskLife};
            await diskTxn(db,'readwrite',(m,d)=>{d.put(part,[key,pos]);m.put(next,key);});
            meta=next; offset=next.bytes; failures=0; validated=true;
          } catch(e) {
            if(signal.aborted || !(e instanceof TypeError || e.name==='AbortError') || ++failures>2)throw e;
            report('retry');
            await new Promise(r=>setTimeout(r,500*failures));
          } finally {
            clearTimeout(timer); signal.removeEventListener('abort',stop);
            ctrl.abort();res?.body?.cancel().catch(()=>{});
          }
        }
        signal.throwIfAborted();
        writer=await handle.createWritable();
        for(let pos=0;pos<meta.total;pos+=diskPart) {
          signal.throwIfAborted();
          const chunk=await diskTxn(db,'readonly',(m,d)=>d.get([key,pos]));
          if(chunk?.length!==Math.min(diskPart,meta.total-pos))throw new Error('本地分段不完整，请重新开始');
          await writer.write(chunk);
        }
        signal.throwIfAborted();
        await writer.close();writer=null;
        await eraseDisk(db,key).catch(()=>{});
        return meta.total;
      } finally {if(writer)await writer.abort().catch(()=>{});db.close();}
    });
  }
  function diskChoice(ui,href,name) {
    const notify = ui.notify || captureDownload();
    if(!canStream())return false;
    ui.track.hidden = true;
    ui.title.textContent='大视频保存方式';
    ui.info.textContent='可续传模式会在本机暂存分段，24 小时内可用原链接继续，过期分段下次访问时清理。请预留约两倍文件空间。';
    ui.file.hidden=ui.share.hidden=ui.discard.hidden=false;
    ui.file.textContent='用浏览器直接下载';
    ui.file.onclick=()=>{ report('native'); link(href,name); };
    ui.discard.textContent='清除本地分段';
    ui.discard.onclick=async()=>{
      try {
        const key=await diskKey(href);
        await navigator.locks.request('jx:'+key,{ifAvailable:true},async lock=>{
          if(!lock) throw new Error();
          const db=await diskDB();try {await eraseDisk(db,key);} finally {db.close();}
        });
        ui.info.textContent='本地分段已清除。';
      }catch{ui.info.textContent='请先停止其他标签页的下载再清除。';}
    };
    ui.share.textContent='保存到磁盘（可续传）';
    ui.close.textContent='关闭';
    ui.share.onclick=async()=>{
      if(current!==ui || ui.share.disabled)return;
      ui.share.disabled=true;
      let handle;
      try {handle=await window.showSaveFilePicker({suggestedName:name});}
      catch {ui.share.disabled=false;return;}
      if(current!==ui)return;
      const start=Date.now();
      ui.track.hidden = false;
      paint(ui, 0, 0);
      ui.title.textContent='正在接收视频';
      ui.file.hidden=ui.share.hidden=ui.discard.hidden=true;
      ui.close.textContent='暂停并保留';
      ui.info.textContent='每完成 4 MiB 保留一个分段。请保持此页打开。';
      try {
        const total=await streamFile(href,handle,ui.controller.signal,(n,t)=>{
          paint(ui,n,t);if(n===t)ui.title.textContent='正在写入文件';
        },notify);
        notify?.('ready');
        report('disk_done',Date.now()-start);report('task_ready',Date.now()-start);
        ui.title.textContent='已写入磁盘';ui.pct.textContent='100%';progress(ui.meter, 100);
        ui.info.textContent=bytes(total)+' · '+name;
      } catch(e){
        const cancelled=ui.controller.signal.aborted;
        report(cancelled?'task_cancel':'task_failed',Date.now()-start);
        if(cancelled)return;
        ui.track.hidden = true;
        ui.title.textContent='保存未完成';
        ui.info.textContent=e.name==='QuotaExceededError'?'本地空间不足，请清除分段或直接下载。':e.message;
        ui.file.hidden=ui.share.hidden=ui.discard.hidden=ui.share.disabled=false;
        ui.share.textContent='重试或继续保存';
      } finally {ui.close.textContent='关闭';}
    };
    return true;
  }
  function large(href,name) {
    if(!canStream())return false;
    const url=new URL(href,location.href);
    if(!['https:','http:'].includes(url.protocol) || url.username || url.password)return false;
    reset();return diskChoice(dialog(),url.href,name);
  }
