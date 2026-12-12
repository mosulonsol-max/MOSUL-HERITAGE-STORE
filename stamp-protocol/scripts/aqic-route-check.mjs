import { repairRouteBounds } from '../src/aqic-unit-repair.mjs';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';

export async function routeCheck() {
  const dir = await mkdtemp(join(tmpdir(),'aqic-route-'));
  const file = join(dir,'candidate.mjs');
  try {
    const source = await readFile(new URL('../src/payment-route-policy.mjs',import.meta.url),'utf8');
    const invoice = {net:'95',fee:'5',maxInput:'120',destination:'recipient',outputMint:'asset'};
    const cases = [];
    const expected = [];
    for (const input of ['0','119','120','121']) for (const minOutput of ['99','100','101']) {
      cases.push({invoice,quotes:[{...invoice,input,minOutput,id:'a',expires:10}]});
      expected.push(input !== '0' && input !== '121' && minOutput !== '99' ? 'classical' : 'unavailable');
    }
    function gate() {
      const result = spawnSync(process.execPath,['--permission','--allow-fs-read='+file,'--input-type=module','-e',`
        import {choosePaymentRoute} from './candidate.mjs';
        const modes=[];
        for(const c of ${JSON.stringify(cases)}) modes.push((await choosePaymentRoute({...c,clock:()=>1})).mode);
        console.log(JSON.stringify(modes));
      `],{cwd:dir,env:{},timeout:2000,maxBuffer:4096,encoding:'utf8'});
      if (result.error || result.status !== 0) throw Error('Candidate runner failed');
      return result.stdout.trim() === JSON.stringify(expected);
    }
    await writeFile(file,source);
    assert.ok(gate());
    const results=[];
    for (const symbol of [' <= BigInt(invoice.maxInput)', ' >= BigInt(invoice.net)']) {
      const broken = source.replace(symbol,symbol.replace('=',''));
      await writeFile(file,broken);
      const result = await repairRouteBounds(file,gate);
      assert.equal(result.status,'accepted-in-sandbox');
      assert.equal(await readFile(file,'utf8'),source);
      assert.ok(gate());
      results.push(result);
    }
    const compound = source.replace(' <= BigInt(invoice.maxInput)',' < BigInt(invoice.maxInput)')
      .replace(' >= BigInt(invoice.net)',' > BigInt(invoice.net)');
    await writeFile(file,compound);
    const joint = await repairRouteBounds(file,gate);
    assert.equal(joint.status,'accepted-in-sandbox');
    assert.equal(joint.edit.changes.length,2);
    assert.equal(await readFile(file,'utf8'),source);
    assert.ok(gate());
    return {module:'payment-route-policy',cases:cases.length,results,joint};
  } finally { await rm(dir,{recursive:true,force:true}); }
}
