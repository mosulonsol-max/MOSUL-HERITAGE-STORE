import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openDevnetInvoices } from '../src/devnet-invoices.mjs';
import { choosePaymentRoute } from '../src/payment-route-policy.mjs';

const mint='3'.repeat(44), destination='4'.repeat(44), payer='5'.repeat(44);
const recipient='6'.repeat(44), merchant='7'.repeat(44), sig='8'.repeat(88), refundSig='9'.repeat(88);
const buyerKey='a'.repeat(43), token='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const memo='MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
function proof({from, to, sender, recipientOwner, reference, amount, signature}) {
  const balance=(accountIndex,owner,amount)=>({accountIndex,owner,mint,programId:token,uiTokenAmount:{amount,decimals:6}});
  return { blockTime:100, meta:{err:null,preTokenBalances:[balance(1,sender,'1000'),balance(2,recipientOwner,'0')],
    postTokenBalances:[balance(2,recipientOwner,amount)]},transaction:{signatures:[signature],message:{
    accountKeys:[{pubkey:sender,signer:true},{pubkey:from},{pubkey:to}],instructions:[
      {programId:memo,parsed:reference},{programId:token,parsed:{type:'transferChecked',info:{
        authority:sender,source:from,destination:to,mint,tokenAmount:{amount,decimals:6}}}}]}}};
}
function setup(t) {
  const dir=mkdtempSync(join(tmpdir(),'qstamp-checkout-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const ledger=new Map();
  const options={path:join(dir,'devnet.sqlite'),mint,destination,clock:()=>100000,
    rpc:async(method,params)=>method==='getGenesisHash'?'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG':ledger.get(params[0])};
  return {open:()=>openDevnetInvoices(options),ledger};
}
function pay(invoice,signature=sig) {
  return proof({from:recipient,to:destination,sender:payer,recipientOwner:merchant,
    reference:invoice.reference,amount:'100',signature});
}
test('a second device resumes the protected checkout after restart and delivery is idempotent',async t=>{
  const {open,ledger}=setup(t);
  let journal=open(), original;
  try {
    original=journal.create('merchant',{payer,amount:'100'});
    const order={type:'reserve',reference:original.reference,sku:'file',buyerKey};
    journal.checkout.merchant('merchant',{type:'set-stock',sku:'file',available:1});
    assert.equal(journal.checkout.merchant('merchant',order).payment,'awaiting-transfer');
    journal.checkout.merchant('merchant',order);
    const second=journal.create('merchant',{payer,amount:'100'});
    assert.throws(()=>journal.checkout.merchant('merchant',{...order,reference:second.reference}),/Out of stock/);
    assert.throws(()=>journal.checkout.buyer({type:'resume',reference:original.reference,buyerKey:'b'.repeat(43)}),/not found/);
    ledger.set(sig,pay(original));
    await journal.verify('merchant',{reference:original.reference,signature:sig});
  } finally { journal.close(); }
  journal=open();
  try {
    const {reference}=original;
    assert.equal(journal.checkout.buyer({type:'resume',reference,buyerKey}).payment,'settled');
    journal.checkout.buyer({type:'dispute',reference,buyerKey,reason:'not-received'});
    const deliver={type:'record-delivery',reference,deliveryReference:'delivery-1'};
    assert.throws(()=>journal.checkout.merchant('merchant',deliver),/not deliverable/);
    journal.checkout.merchant('merchant',{type:'resolve-dispute',reference});
    assert.deepEqual(journal.checkout.merchant('merchant',deliver),journal.checkout.merchant('merchant',deliver));
    assert.throws(()=>journal.checkout.merchant('merchant',{...deliver,deliveryReference:'delivery-2'}),/already recorded/);
  } finally { journal.close(); }
});
test('cancellation returns stock once and a late payment is recorded for review',async t=>{
  const {open,ledger}=setup(t);
  const j=open();
  try {
    const row=j.create('merchant',{payer,amount:'100'});
    const {reference}=row;
    j.checkout.merchant('merchant',{type:'set-stock',sku:'file',available:1});
    j.checkout.merchant('merchant',{type:'reserve',reference,sku:'file',buyerKey});
    for(let i=0;i<2;i++)j.checkout.merchant('merchant',{type:'cancel',reference});
    assert.equal(j.checkout.merchant('merchant',null).inventory[0].available,1);
    ledger.set(sig,pay(row));
    await j.verify('merchant',{reference,signature:sig});
    assert.equal(j.checkout.buyer({type:'resume',reference,buyerKey}).payment,'paid-after-cancel');
    assert.throws(()=>j.checkout.merchant('merchant',{type:'record-delivery',reference,deliveryReference:'one'}),/not deliverable/);
  } finally {j.close();}
});
test('partial refunds reserve only paid amounts and verify the original payer as recipient',async t=>{
  const {open,ledger}=setup(t);
  const j=open();
  try {
    const row=j.create('merchant',{payer,amount:'100'});
    ledger.set(sig,pay(row));
    await j.verify('merchant',{reference:row.reference,signature:sig});
    const ask={type:'request-refund',reference:row.reference,requestId:'one',amount:'40',destination:recipient};
    const receipt=await j.refunds('merchant',ask);
    assert.deepEqual(await j.refunds('merchant',ask),receipt);
    await assert.rejects(j.refunds('merchant',{...ask,requestId:'two',amount:'61'}),/exceeds/);
    const confirm={type:'verify-refund',reference:receipt.reference,signature:refundSig};
    const tx=proof({from:destination,to:recipient,sender:merchant,recipientOwner:merchant,
      reference:receipt.reference,amount:'40',signature:refundSig});
    ledger.set(refundSig,tx);
    await assert.rejects(j.refunds('merchant',confirm),/matching/);
    tx.meta.postTokenBalances[0].owner=payer;
    const verified=await j.refunds('merchant',confirm);
    assert.equal(verified.state,'refunded');
    assert.deepEqual(await j.refunds('merchant',confirm),verified);
    await assert.rejects(j.refunds('other',confirm),/Invalid refund proof/);
  } finally {j.close();}
});
test('invalid or expired routing advice falls back without weakening constraints',async()=>{
  let now=100;
  const invoice={net:'50000000',fee:'250000',maxInput:'1000',outputMint:'usdc',destination:'seller'};
  const good={id:'valid',input:'900',minOutput:'50250000',net:invoice.net,fee:invoice.fee,
    outputMint:invoice.outputMint,destination:invoice.destination,expires:200};
  const quotes=[good,{...good,id:'incorrect',minOutput:'50249999'}];
  const options={invoice,quotes,clock:()=>now};
  assert.equal((await choosePaymentRoute({...options,suggest:()=> 'incorrect'})).mode,'classical');
  assert.equal((await choosePaymentRoute({...options,suggest:()=>{throw Error('offline');}})).mode,'classical');
  assert.equal((await choosePaymentRoute({...options,suggest:()=>new Promise(()=>{}),limitMs:5})).mode,'classical');
  assert.equal((await choosePaymentRoute({...options,suggest:()=>{now=200;return 'valid';}})).mode,'unavailable');
});

test('a snapshot older than payment recovers the receipt by verifying the chain again', async t=>{
  const {DatabaseSync,backup}=await import('node:sqlite');
  const dir=mkdtempSync(join(tmpdir(),'qstamp-old-snapshot-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,'current.sqlite'), snapshot=join(dir,'before-payment.sqlite');
  let tx;
  const options={mint,destination,clock:()=>100000,rpc:async method=>
    method==='getGenesisHash'?'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG':tx};
  const active=openDevnetInvoices({...options,path});
  try {
    const invoice=active.create('merchant',{payer,amount:'100'});
    const source=new DatabaseSync(path,{readOnly:true});
    try { await backup(source,snapshot); } finally { source.close(); }
    tx=pay(invoice);
    const claim={reference:invoice.reference,signature:sig};
    const first=await active.verify('merchant',claim);
    const recovered=openDevnetInvoices({...options,path:snapshot});
    try {
      assert.equal(recovered.list('merchant')[0].state,'awaiting-transfer');
      assert.deepEqual(await recovered.verify('merchant',claim),first);
      assert.deepEqual(await recovered.verify('merchant',claim),first);
    } finally { recovered.close(); }
  } finally {active.close();}
});

test('a refund request blocks first fulfillment but preserves an existing receipt',async t=>{
  const {open,ledger}=setup(t);
  const j=open();
  try {
    j.checkout.merchant('merchant',{type:'set-stock',sku:'file',available:2});
    for(const [index,txSignature] of [sig,refundSig].entries()){
      const row=j.create('merchant',{payer,amount:'100'});
      const {reference}=row;
      j.checkout.merchant('merchant',{type:'reserve',reference,sku:'file',buyerKey});
      ledger.set(txSignature,pay(row,txSignature));
      await j.verify('merchant',{reference,signature:txSignature});
      const delivery={type:'record-delivery',reference,deliveryReference:'delivery-'+index};
      if(index===1)j.checkout.merchant('merchant',delivery);
      await j.refunds('merchant',{type:'request-refund',reference,requestId:'test',amount:'100',destination:recipient});
      if(index===0) assert.throws(()=>j.checkout.merchant('merchant',delivery),/refund requires/);
      else assert.equal(j.checkout.merchant('merchant',delivery).fulfillment,'delivery-1');
    }
  } finally { j.close(); }
});

test('routing advice cannot select a more expensive route or mutate the approved quote', async ()=>{
  const invoice={net:'50',fee:'2',maxInput:'100',outputMint:'mint',destination:'merchant'};
  const cheaper={id:'cheap',net:'50',fee:'2',input:'80',minOutput:'52',outputMint:'mint',destination:'merchant',expires:200};
  const costly={...cheaper,id:'costly',input:'90'};
  const result=await choosePaymentRoute({ invoice, quotes:[cheaper,costly,null],clock:()=>100,
    suggest:()=>{ cheaper.destination='changed'; return 'costly'; }});
  assert.equal(result.mode,'classical');
  assert.equal(result.quote.input,'80');
  assert.equal(result.quote.destination,'merchant');
});

test('advisory selection rejects ambiguous identifiers', async ()=>{
  const invoice={net:'50',fee:'2',maxInput:'100',outputMint:'mint',destination:'merchant'};
  const quote={id:'duplicate',net:'50',fee:'2',input:'80',minOutput:'52',outputMint:'mint',destination:'merchant',expires:200};
  const result=await choosePaymentRoute({invoice,quotes:[quote,{...quote,input:'90'}],clock:()=>100,
    suggest:()=> 'duplicate'});
  assert.equal(result.mode,'classical');
  assert.equal(result.quote.input,'80');
});

test('delivery retry survives an open dispute and a restart without reusing the receipt on another order', async t => {
  const { open, ledger } = setup(t);
  const owner = 'merchant';
  const first = open();
  let original;
  let second;
  try {
    first.checkout.merchant(owner, { type: 'set-stock', sku: 'file', available: 2 });
    original = first.create(owner, { payer, amount: '100' });
    second = first.create(owner, { payer, amount: '100' });
    for (const [invoice, signature] of [[original, sig], [second, refundSig]]) {
      first.checkout.merchant(owner, { type: 'reserve', reference: invoice.reference, sku: 'file', buyerKey });
      ledger.set(signature, pay(invoice, signature));
      await first.verify(owner, { reference: invoice.reference, signature });
    }
    first.checkout.merchant(owner, { type: 'record-delivery', reference: original.reference, deliveryReference: 'receipt-1' });
    first.checkout.buyer({ type: 'dispute', reference: original.reference, buyerKey, reason: 'not-received' });
  } finally {
    first.close();
  }
  const reopened = open();
  try {
    const command = { type: 'record-delivery', deliveryReference: 'receipt-1' };
    const replay = reopened.checkout.merchant(owner, { ...command, reference: original.reference });
    assert.equal(replay.fulfillment, 'receipt-1');
    assert.equal(replay.disputeResolved, false);
    assert.throws(() => reopened.checkout.merchant(owner, { ...command, reference: second.reference }), /already assigned/);
    assert.equal(reopened.checkout.merchant(owner, { type: 'inspect', reference: second.reference }).fulfillment, null);
  } finally {
    reopened.close();
  }
});
