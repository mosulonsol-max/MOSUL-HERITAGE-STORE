import {DatabaseSync} from 'node:sqlite';

// Prequential evaluation: predict before each scheduled read. No request payloads,
// operator labels or wallet data are admitted. Scores never grant permissions.
export function openMonitor(path, probe, now=Date.now) {
  const db=new DatabaseSync(path);
  db.exec(`PRAGMA busy_timeout=2000;
    CREATE TABLE IF NOT EXISTS aqic_probes(
      id INTEGER PRIMARY KEY, at INTEGER NOT NULL, failed INTEGER NOT NULL CHECK(failed IN (0,1)),
      ms INTEGER NOT NULL, prediction REAL NOT NULL, baseline REAL NOT NULL
    ) STRICT;`);
  const rows=db.prepare('SELECT * FROM aqic_probes ORDER BY id DESC LIMIT 1440');
  const record=db.prepare('INSERT INTO aqic_probes(at,failed,ms,prediction,baseline) VALUES(?,?,?,?,?)');
  function state(){
    const data=rows.all();
    const n=data.length;
    const failures=data.reduce((a,r)=>a+r.failed,0);
    const baseline=(1+failures)/(2+n);
    const context=data.filter((_,i)=>data[i+1]?.failed===data[0]?.failed);
    const prediction=(4*baseline+context.reduce((a,r)=>a+r.failed,0))/(4+context.length);
    const score=k=>n?data.reduce((a,r)=>a+(r[k]-r.failed)**2,0)/n:null;
    return {samples:n,failures,lastAt:data[0]?.at??null,lastMs:data[0]?.ms??null,
      lastFailed:n?!!data[0].failed:null,stale:!n||now()-data[0].at>150000,
      brier:score('prediction'),baselineBrier:score('baseline'),mode:'shadow',
      prediction,baseline};
  }
  let busy=false,closed=false;
  async function sample(){
    if(busy||closed) return;
    busy=true;
    try {
      const {prediction,baseline}=state();
      const start=performance.now();
      let failed=1;
      try {
        const height=await probe('getBlockHeight',[]);
        failed=Number(!Number.isSafeInteger(height)||height<=0);
      } catch { /* Record failure without the upstream payload. */ }
      if(closed) return;
      record.run(now(),failed,Math.round(performance.now()-start),prediction,baseline);
      db.exec('DELETE FROM aqic_probes WHERE id <= (SELECT max(id)-1440 FROM aqic_probes)');
    } finally {busy=false;}
  }
  return {sample,status(){
    const {prediction,baseline,...status}=state();
    return status;
  },close(){closed=true;db.close();}};
}
