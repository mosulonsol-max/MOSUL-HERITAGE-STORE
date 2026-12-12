import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,link,symlink,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {createReviewRpc} from '../src/telorith-review-rpc.mjs';
import {repairArithmeticOperators} from '../src/aqic-unit-repair.mjs';
const chain='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const backup=async m=>m==='getGenesisHash'?chain:2;

test('quarantine, recheck chain and recover without accepting writes',async()=>{
  let t=0,n=0;
  const rpc=createReviewRpc([async m=>m==='getGenesisHash'?(++n===1?'bad':chain):1,backup],()=>t);
  await assert.rejects(rpc('sendTransaction',[]));
  assert.equal(n,0);
  const height=()=>rpc('getBlockHeight',[]);
  assert.equal(await height(),2);
  assert.equal(await height(),2);
  assert.equal(n,1);
  t=1001;
  assert.deepEqual(await Promise.all([height(),height()]),[1,2]);
  assert.equal(rpc.health().recovered,1);
});
test('forecast redirects before timeout and expires',async()=>{
  let t=0,d=0;
  const rpc=createReviewRpc([async m=>{
    if(m==='getGenesisHash') return chain;
    t+=(d+=1200);
    return 1;
  },backup],()=>t);
  const height=()=>rpc('getBlockHeight',[]);
  for(let i=0;i<3;i++) assert.equal(await height(),1);
  assert.equal(await height(),2);
  t+=30001;
  assert.equal(await height(),1);
});
test('repair rejects links, ambiguous gates and changes during verification',async()=>{
  const dir=await mkdtemp(tmpdir()+'/repair-');
  const f=dir+'/a';
  try {
    await writeFile(f,'a + b');
    await assert.rejects(repairArithmeticOperators(f,()=>({})),/verification/);
    let n=0;
    await assert.rejects(repairArithmeticOperators(f,async()=>{
      if(!n++) return false;
      await writeFile(f,'changed');
      return true;
    }),/verification/);
    assert.equal(await readFile(f,'utf8'),'a + b');
    await symlink(f,f+'s');
    await assert.rejects(repairArithmeticOperators(f+'s',()=>true));
    await link(f,f+'h');
    await assert.rejects(repairArithmeticOperators(f,()=>true),/Unsafe/);
  } finally {await rm(dir,{recursive:true,force:true});}
});
test('parameter errors cannot force a global outage',async()=>{
  const rpc=createReviewRpc([async m=>{
    if(m==='getMinimumBalanceForRentExemption') throw Error('rejected');
    return backup(m);
  }]);
  await assert.rejects(rpc('getMinimumBalanceForRentExemption',[82]));
  assert.equal(await rpc('getBlockHeight',[]),2);
  assert.equal(rpc.health().quarantined,0);
});
