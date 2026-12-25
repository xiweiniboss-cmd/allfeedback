async function mediaRanking(env,site,routes) {
  const original = routes.slice();
  let timer;
  try {
    const query=env.PARSE_DB.prepare('SELECT route,sum(n) n,sum(ok) ok,sum(ms) ms,sum(priced) priced,sum(micros) micros FROM media_window '+
      'WHERE slot BETWEEN ? AND ? AND site=? GROUP BY route');
    const slot=Math.floor(Date.now()/300000);
    const rows=await Promise.race([query.bind(slot-11,slot,site).all(),new Promise(resolve=>{
      timer=setTimeout(()=>resolve(null),350);
    })]);
    const scores=new Map();
    const usage=new Map((rows?.results||[]).map(r=>[r.route,r]));
    const chargeRoute={xhs_media:'rf_media',xhs_detail:'rf_detail'};
    for(const r of rows?.results || []) {
      if(r.n<5 || !routes.includes(r.route)) continue;
      // Give new routes a neutral prior. A reduced priority never removes a fallback.
      const c=usage.get(chargeRoute[r.route]) || r;
      const cost=c.priced===c.n ? Math.min(0.12, c.micros/1e6/c.n*0.015) : 0;
      scores.set(r.route,(r.ok+2)/(r.n+4)-Math.min(.2,r.ms/r.n/60000)-cost);
    }
    const score = k=>scores.get(k) ?? .5;
    const best=original.slice().sort((a,b)=>score(b)-score(a));
    return score(best[0])-score(original[0])>.12 ? best : original;
  } catch {return original;}
  finally {clearTimeout(timer);}
}
