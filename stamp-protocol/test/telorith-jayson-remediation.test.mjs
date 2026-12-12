import test from 'node:test';
import { mkdtemp, mkdir, copyFile, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

test('TELORITH isolated Jayson 5 remediation candidate', {timeout:100000}, async () => {
  if (process.env.RENDER !== 'true') return;
  const root=await mkdtemp(join(tmpdir(),'telorith-audit-'));
  const cwd=join(root,'tools','devnet-issuance');
  const run=(args,timeout=35000)=>spawnSync('npm',args,{cwd,encoding:'utf8',timeout,maxBuffer:4*1024*1024,env:{PATH:process.env.PATH,HOME:root,npm_config_registry:'https://registry.npmjs.org/',npm_config_fetch_retries:'0',npm_config_fetch_timeout:'12000'}});
  try {
    await mkdir(cwd,{recursive:true}); await mkdir(join(root,'src'));
    const base=fileURLToPath(new URL('../tools/devnet-issuance/',import.meta.url));
    for(const f of ['package.json','package-lock.json','issuance.mjs','issuance.test.mjs','devnet.mjs']) await copyFile(join(base,f),join(cwd,f));
    await copyFile(new URL('../src/supply.mjs',import.meta.url),join(root,'src','supply.mjs'));
    const pkg=JSON.parse(await readFile(join(cwd,'package.json'),'utf8'));
    pkg.overrides={...pkg.overrides,jayson:'5.1.0'};
    await writeFile(join(cwd,'package.json'),JSON.stringify(pkg,null,2)+'\n');
    const install=run(['install','--ignore-scripts','--no-audit','--no-fund']);
    if(install.status!==0){console.log('TELORITH_REMEDIATION_INSTALL_FAILED '+JSON.stringify({status:install.status,error:install.error?.code,stderr:install.stderr?.slice(-1800)}));return;}
    const check=run(['test']);
    console.log('TELORITH_REMEDIATION_TEST '+JSON.stringify({status:check.status,stdout:check.stdout?.slice(-3500),stderr:check.stderr?.slice(-1500)}));
    const audit=run(['audit','--package-lock-only','--ignore-scripts','--json']);
    const report=JSON.parse(audit.stdout);
    if(!report.metadata?.vulnerabilities||!report.vulnerabilities) throw Error('Missing audit data');
    console.log('TELORITH_REMEDIATION_AUDIT '+JSON.stringify({summary:report.metadata.vulnerabilities,packages:Object.keys(report.vulnerabilities)}));
    if(check.status===0){
      const lock=await readFile(join(cwd,'package-lock.json'));
      const digest=createHash('sha256').update(lock).digest('hex');
      const payload=lock.toString('base64');
      console.log('TELORITH_REMEDIATION_LOCK '+JSON.stringify({sha256:digest,bytes:lock.length,chunks:Math.ceil(payload.length/2800)}));
      for(let i=0;i<payload.length;i+=2800) console.log('TELORITH_REMEDIATION_LOCK_CHUNK '+JSON.stringify({index:i/2800,data:payload.slice(i,i+2800)}));
    }
  } catch(error){console.log('TELORITH_REMEDIATION_ERROR '+JSON.stringify({message:error.message}));}
  finally{await rm(root,{recursive:true,force:true});}
});
