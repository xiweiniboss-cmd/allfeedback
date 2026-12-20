// BEGIN shared media monitor
async function monitorMedia(db,now=Date.now()) {
  if(!db?.prepare)return;
  // Three closed five-minute buckets, compared with the preceding hour.
  const slot=Math.floor(now/300000);
  const sql="WITH recent AS (SELECT site,route,SUM(n) n,SUM(ok) ok,SUM(slow) slow,SUM(priced) priced,SUM(micros) micros "+
    "FROM media_window WHERE slot>=?1-3 AND slot<?1 GROUP BY site,route), "+
    "base AS (SELECT site,route,SUM(n) n,SUM(priced) priced,SUM(micros) micros FROM media_window "+
    "WHERE slot>=?1-15 AND slot<?1-3 GROUP BY site,route) "+
    "INSERT OR IGNORE INTO media_alert(slot,site,route,reason,n,affected) "+
    "SELECT ?1,site,route,'failure',n,n-ok FROM recent WHERE n>=5 AND (n-ok)*10>=4*n "+
    "UNION ALL SELECT ?1,site,route,'latency',n,slow FROM recent WHERE n>=5 AND slow*2>=n AND route<>'task' "+
    "UNION ALL SELECT ?1,r.site,r.route,'volume',r.n,b.n FROM recent r JOIN base b USING(site,route) "+
    "WHERE r.route IN ('rf_media','rf_detail','rapid') AND b.n>=4 AND r.n>=10 AND r.n*4>=3*b.n "+
    "UNION ALL SELECT ?1,r.site,r.route,'spend',r.n,r.priced FROM recent r JOIN base b USING(site,route) "+
    "WHERE r.n>=5 AND r.priced=r.n AND b.priced=b.n AND b.micros>0 AND r.micros*4>=b.micros*3";
  await db.prepare(sql).bind(slot).run();
}
// END shared media monitor
