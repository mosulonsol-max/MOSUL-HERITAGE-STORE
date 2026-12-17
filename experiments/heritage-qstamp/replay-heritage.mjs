import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [projectDir, chainEvidence, fixtureZip] = process.argv.slice(2);
if (!projectDir || !chainEvidence || !fixtureZip) throw Error('Usage: replay-heritage.mjs QSTAMP_PROJECT_DIR CHAIN_EVIDENCE_JSON TEST_FIXTURE_ZIP');
const project = resolve(projectDir);
const { createQstampServer } = await import(pathToFileURL(join(project, 'src/server.mjs')));
const { verifyInvoicePayment } = await import(pathToFileURL(join(project, 'src/devnet-invoices.mjs')));
const proof = JSON.parse(readFileSync(join(project,'evidence/devnet-invoice-live.json')));
const samples = JSON.parse(readFileSync(chainEvidence));
const invoice = proof.receipt, transfer = samples[0].getTransaction;
assert.equal(proof.network, 'devnet');
for (const s of samples) {
 assert.equal(s.getGenesisHash, 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG');
 assert.equal(s.getTransaction.transaction.signatures[0], proof.successfulTransaction);
 assert.equal(s.getTransaction.slot, transfer.slot);
 assert.ok(verifyInvoicePayment(invoice, s.getTransaction));
}
const artifact=readFileSync(fixtureZip);
const hash = buf => createHash('sha256').update(buf).digest('hex');
const work=mkdtempSync(join(tmpdir(),'qstamp-heritage-replay-'));
const dbpath=join(work,'devnet.sqlite');
const principal={id:'heritage-replay',role:'issuer',token:randomBytes(32).toString('base64url')};
const key = randomBytes(32).toString('base64url');
const sku='heritage-fixture-000001';
let lookups=0, qstamp, heritage;
const start = async server => { server.listen(0,'127.0.0.1'); await once(server,'listening'); return 'http://127.0.0.1:'+server.address().port; };
const newQstamp = () => createQstampServer({path:dbpath,principals:[principal],invoiceConfig:{
 mint:invoice.mint,destination:invoice.destination,clock:()=> (invoice.created+1)*1000,
 rpc:async (method, params)=>{
  if(method==='getGenesisHash')return samples[0].getGenesisHash;
  assert.equal(method,'getTransaction');
  assert.equal(params[1].commitment,'finalized');
  lookups++;
  return params[0]===proof.successfulTransaction ? transfer : null;
 }
}});
let gateway;
const send=(path,data,priv=true)=>fetch(gateway+path,{method:'POST',headers:{
 'content-type':'application/json',...(priv?{authorization:'Bearer '+principal.token}:{})
},body:JSON.stringify(data)});
const checkBody=async (res, status)=>{const body=await res.json();assert.equal(res.status,status,JSON.stringify(body));return body;};
const operate=(type,args={})=>send('/api/devnet-checkout',{type,reference:invoice.reference,...args});
const status=()=>send('/api/devnet-checkout/resume',{type:'resume',reference:invoice.reference,buyerKey:key},false);
const verify=(signature)=>send('/api/devnet-invoices',{type:'verify',reference:invoice.reference,signature});
try {
 qstamp=newQstamp(); gateway=await start(qstamp);
 // Restore the recorded invoice fields only; leave it unpaid before replay.
 // No receipt or balance is preloaded; actual data read from Devnet must pass QSTAMP verification.
 const db = new DatabaseSync(dbpath);
 db.prepare('INSERT INTO qstamp_devnet_invoices VALUES (?,?,?,?,?,?,?,?,NULL)').run(invoice.reference,principal.id,
  invoice.payer,invoice.amount,invoice.mint,invoice.destination,invoice.created,invoice.expires);
 db.close();
 heritage=createServer(async (req,res)=>{
  res.setHeader('cache-control','no-store');
  if(req.headers.authorization!=='Bearer '+key) {res.writeHead(403);return res.end();}
  const r=await status();
  if(!r.ok){res.writeHead(503);return res.end();}
  const record=await r.json();
  if(req.url==='/order'){res.writeHead(200,{'content-type':'application/json'});return res.end(JSON.stringify(record));}
  if(req.url!=='/download'){res.writeHead(404);return res.end();}
  if(record.payment!=='settled'||record.sku!==sku||record.reference!==invoice.reference||
    record.amount!==invoice.amount||record.mint!==invoice.mint||record.destination!==invoice.destination||
    record.signature!==proof.successfulTransaction){res.writeHead(409);return res.end();}
  const fulfilled=await operate('record-delivery',{deliveryReference:'fixture-'+hash(artifact)});
  if(!fulfilled.ok){res.writeHead(409);return res.end();}
  res.writeHead(200,{'content-type':'application/zip','content-disposition':'attachment; filename="DEVNET-ONLY.zip"'});
  res.end(artifact);
 });
 const page=await start(heritage);
 const buyer=(path,t=key)=>fetch(page+path,{headers:{authorization:'Bearer '+t}});
 await checkBody(await operate('set-stock',{sku,available:1}),200);
 await checkBody(await operate('reserve',{sku,buyerKey:key}),200);
 assert.equal((await checkBody(await buyer('/order'),200)).payment,'awaiting-transfer');
 assert.equal((await buyer('/download')).status,409);
 const invalid=await verify('9'.repeat(88));
 assert.ok([400,409,422].includes(invalid.status));
 assert.equal((await buyer('/download')).status,409);
 const paid=await checkBody(await verify(proof.successfulTransaction),200);
 assert.equal(paid.state,'settled');
 const used=lookups;
 assert.deepEqual(await checkBody(await verify(proof.successfulTransaction),200),paid);
 assert.equal(lookups,used);
 const download=await buyer('/download');
 assert.equal(download.status,200);
 assert.equal(hash(Buffer.from(await download.arrayBuffer())),hash(artifact));
 assert.equal((await buyer('/download','b'.repeat(43))).status,403);

 qstamp.closeAllConnections(); await new Promise(resolve=>qstamp.close(resolve));qstamp=newQstamp();gateway=await start(qstamp);
 const recovered = await buyer('/download');
 assert.equal(recovered.status,200);
 assert.equal(hash(Buffer.from(await recovered.arrayBuffer())),hash(artifact));
 assert.equal((await checkBody(await buyer('/order'),200)).fulfillment,'fixture-'+hash(artifact));
 console.log(JSON.stringify({result:'passed',mode:'historical Devnet replay through local HTTP services',
  qstampOwnerLedger:'isolated SQLite',transactionSlot:transfer.slot,sourceCount:samples.length,
  blockedBeforePayment:true,blockedInvalidPayment:true,repeatSettlesOnce:true,blockedDifferentBuyer:true,
  preservedAfterRestart:true,downloadHash:hash(artifact),download:'test fixture only',broadcasts:0,publicLaunch:false},null,2));
}finally{
 for(const s of [heritage,qstamp])if(s?.listening){s.closeAllConnections();await new Promise(resolve=>s.close(resolve));}
 rmSync(work,{recursive:true,force:true});
}
