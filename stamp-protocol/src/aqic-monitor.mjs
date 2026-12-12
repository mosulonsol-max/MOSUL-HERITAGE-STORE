import {DatabaseSync} from 'node:sqlite';

// Prequential evaluation: predict before each scheduled read. No request payloads,
// operator labels or wallet data are admitted. Scores never grant permissions.
export function openMonitor(path, probe, now=Date.now) {
  const db=new DatabaseSync(path);
  db.exec(`PRAGMA busy_timeout=2000;
    CREATE TABLE IF NOT EXISTS aqic_probes_v2(
      id INTEGER PRIMARY KEY, at INTEGER NOT NULL, failed INTEGER NOT NULL CHECK(failed IN (0,1)),
      height INTEGER, ms INTEGER NOT NULL, prediction REAL NOT NULL, baseline REAL NOT NULL
    ) STRICT;`);
  const rows=db.prepare('SELECT * FROM aqic_probes_v2 ORDER BY id DESC LIMIT 1440');
  const record=db.prepare('INSERT INTO aqic_probes_v2(at,failed,ms,prediction,baseline,height) VALUES(?,?,?,?,?,?)');
  function state(){
    const data=rows.all();
    const n=data.length;
    const failures=data.reduce((a,r)=>a+r.failed,0);
    const baseline=(1+failures)/(2+n);
    const gap=now()-(data[0]?.at??0);
    const stale=!n || gap<0 || gap>150000;
    const context=stale?[]:data.filter((r,i)=>data[i+1]?.failed===data[0]?.failed &&
      r.at>=data[i+1].at && r.at-data[i+1].at<=150000);
    const prediction=(4*baseline+context.reduce((a,r)=>a+r.failed,0))/(4+context.length);
    const score=k=>n?data.reduce((a,r)=>a+(r[k]-r.failed)**2,0)/n:null;
    return {samples:n,failures,lastAt:data[0]?.at??null,lastMs:data[0]?.ms??null,
      previousForecast:data[0]?.prediction??null,lastFailed:n?!!data[0].failed:null,stale,lastHeight:data[0]?.height??null,
      brier:score('prediction'),baselineBrier:score('baseline'),mode:'shadow',
      prediction,baseline};
  }
  let busy=false,closed=false;
  async function sample(){
    if(busy||closed) return;
    busy=true;
    try {
      const {prediction,baseline,lastHeight,stale}=state();
      const start=performance.now();
      let failed=1,height=null;
      try {
        const value=await probe('getBlockHeight',[]);
        if(Number.isSafeInteger(value)&&value>0) height=value;
        failed=Number(height===null || (!stale && lastHeight!==null && height<=lastHeight));
      } catch { /* Record failure without the upstream payload. */ }
      if(closed) return;
      record.run(now(),failed,Math.round(performance.now()-start),prediction,baseline,height);
      db.exec('DELETE FROM aqic_probes_v2 WHERE id <= (SELECT max(id)-1440 FROM aqic_probes_v2)');
    } finally {busy=false;}
  }
  return {sample,status(){
    const {prediction,baseline,...status}=state();
    return status;
  },close(){closed=true;db.close();}};
}
