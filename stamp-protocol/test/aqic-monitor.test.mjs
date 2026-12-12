import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openMonitor} from '../src/aqic-monitor.mjs';

test('scheduled shadow learner scores before learning, skips overlap and resumes after restart',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'monitor-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  let now=1;
  const open=()=>openMonitor(join(dir,'history'),async()=>{
    if(now%2) throw Error('offline');
    return 800;
  },()=>now);
  let m=open();
  await Promise.all([m.sample(),m.sample()]);
  assert.equal(m.status().samples,1);
  assert.equal(m.status().brier,0.25);
  m.close();
  m=open();
  try {
    assert.equal(m.status().failures,1);
    for(now=2;now<=100;now++) await m.sample();
    assert.equal(m.status().failures,50);
    assert.ok(m.status().brier<m.status().baselineBrier);
    now+=160000;
    assert.equal(m.status().stale,true);
  } finally {m.close();}
});

test('a stalled block height counts as degraded, clock reversal and long gaps are stale',async()=>{
  let at=1000;
  const monitor=openMonitor(':memory:',async()=>100,()=>at);
  try {
    await monitor.sample();
    at+=60000;
    await monitor.sample();
    assert.equal(monitor.status().lastFailed,true);
    at--;
    assert.equal(monitor.status().stale,true);
    at+=200000;
    assert.equal(monitor.status().stale,true);
    await monitor.sample();
    assert.equal(monitor.status().lastFailed,false);
  } finally {monitor.close();}
});
