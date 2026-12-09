import assert from 'node:assert/strict';
import test from 'node:test';
import { openDevnetInvoices, verifyInvoicePayment } from '../src/devnet-invoices.mjs';

const genesis='EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const token='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const memo='MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
const mint='3'.repeat(44), destination='4'.repeat(44), payer='5'.repeat(44);
const signature='6'.repeat(88), otherAddress='7'.repeat(44);
const base={mint,destination,payer,amount:'100',reference:'qstamp-test',created:100,expires:3700};

function confirmed(invoice=base) {
  const balance=amount=>({accountIndex:1,mint,programId:token,uiTokenAmount:{amount,decimals:6}});
  return {
    blockTime:100,
    meta:{err:null,preTokenBalances:[balance('20')],postTokenBalances:[balance('120')]},
    transaction:{signatures:[signature],message:{
      accountKeys:[{pubkey:payer,signer:true},{pubkey:destination}],
      instructions:[{programId:memo,parsed:invoice.reference},{programId:token,
        parsed:{type:'transferChecked',info:{mint,destination,authority:payer,tokenAmount:{amount:'100',decimals:6}}}}],
    }},
  };
}

const cases=[
  ['failed on-chain transaction',tx=>{tx.meta.err={InstructionError:[0,'InvalidArgument']};}],
  ['creation time is in the future',tx=>{tx.blockTime=99;}],
  ['expiry already passed at execution',tx=>{tx.blockTime=3701;}],
  ['missing chain timestamp',tx=>{tx.blockTime=null;}],
  ['payer declined or did not sign',tx=>{tx.transaction.message.accountKeys[0].signer=false;}],
  ['different wallet signed',tx=>{tx.transaction.message.accountKeys[0].pubkey=otherAddress;}],
  ['malformed RPC account keys',tx=>{tx.transaction.message.accountKeys={};}],
  ['merchant destination absent from account keys',tx=>{tx.transaction.message.accountKeys.pop();}],
  ['missing memo',tx=>{tx.transaction.message.instructions.shift();}],
  ['duplicate memo',tx=>{tx.transaction.message.instructions.push({programId:memo,parsed:base.reference});}],
  ['memo for different invoice',tx=>{tx.transaction.message.instructions[0].parsed='other';}],
  ['unexpected token program',tx=>{tx.transaction.message.instructions[1].programId=otherAddress;}],
  ['multiple token instructions',tx=>{tx.transaction.message.instructions.push(tx.transaction.message.instructions[1]);}],
  ['unverified transfer form',tx=>{tx.transaction.message.instructions[1].parsed.type='transfer';}],
  ['same ticker but different mint',tx=>{tx.transaction.message.instructions[1].parsed.info.mint=otherAddress;}],
  ['merchant destination changed',tx=>{tx.transaction.message.instructions[1].parsed.info.destination=otherAddress;}],
  ['different signing authority',tx=>{tx.transaction.message.instructions[1].parsed.info.authority=otherAddress;}],
  ['declared amount short by one raw unit',tx=>{tx.transaction.message.instructions[1].parsed.info.tokenAmount.amount='99';}],
  ['declared amount over by one raw unit',tx=>{tx.transaction.message.instructions[1].parsed.info.tokenAmount.amount='101';}],
  ['mismatched token decimal precision',tx=>{tx.transaction.message.instructions[1].parsed.info.tokenAmount.decimals=5;}],
  ['net merchant balance short by one raw unit',tx=>{tx.meta.postTokenBalances[0].uiTokenAmount.amount='119';}],
  ['net merchant balance exceeds invoice by one raw unit',tx=>{tx.meta.postTokenBalances[0].uiTokenAmount.amount='121';}],
  ['missing merchant balance evidence',tx=>{delete tx.meta.postTokenBalances;}],
  ['malformed RPC balance evidence',tx=>{tx.meta.preTokenBalances={};}],
  ['balance belongs to another account index',tx=>{tx.meta.postTokenBalances[0].accountIndex=0;}],
  ['balance includes an invalid raw unit',tx=>{tx.meta.postTokenBalances[0].uiTokenAmount.amount='1.2';}],
];

for(const [name,mutate] of cases) test(name,()=>{
  const tx=confirmed();
  assert.equal(verifyInvoicePayment(base,tx),true);
  mutate(tx);
  assert.equal(verifyInvoicePayment(base,tx),false);
});

test('exact expiry time is accepted',()=>{
  const tx=confirmed(); tx.blockTime=base.expires;
  assert.equal(verifyInvoicePayment(base,tx),true);
});

test('wrong chain, outage, missing finalization and conflicting signature leave invoice open',async()=>{
  let now=100_000, fault='wrong-chain';
  let invoice;
  const journal=openDevnetInvoices({path:':memory:', mint,destination,clock:()=>now,rpc:async(method,params)=>{
    if (method==='getGenesisHash') return fault==='wrong-chain'?'other':genesis;
    assert.equal(params[1].commitment,'finalized');
    if(fault==='offline') throw Error('RPC unavailable');
    if(fault==='not-finalized') return null;
    const tx=confirmed(invoice);
    if(fault==='conflict') tx.transaction.signatures=['8'.repeat(88)];
    return tx;
  }});
  try {
    invoice=journal.create('merchant',{payer,amount:'100'});
    const claim={reference:invoice.reference,signature};
    for(const [mode,reason] of [['wrong-chain',/network/],['offline',/unavailable/],
      ['not-finalized',/matching/],['conflict',/matching/]]){
      fault=mode;
      await assert.rejects(journal.verify('merchant',claim),reason);
      assert.equal(journal.list('merchant')[0].state,'awaiting-transfer');
    }
    now=(invoice.expires+1)*1000;
    assert.equal(journal.list('merchant')[0].state,'expired');
    fault='recovered';
    assert.equal((await journal.verify('merchant',claim)).state,'settled');
    await assert.rejects(journal.verify('merchant',{...claim,signature:'8'.repeat(88)}),/already settled/);
    assert.deepEqual(journal.list('other'),[]);
  } finally { journal.close(); }
});

test('authenticated invoice API scopes disclosure and binds the finalized receipt to the original payer', async t=>{
  const {createQstampServer}=await import('../src/server.mjs');
  const {once}=await import('node:events');
  const issuer='payment_acceptance_issuer_0000000000';
  const member='payment_acceptance_member_0000000000';
  let evidence;
  const server=createQstampServer({principals:[
    {id:'issuer',role:'issuer',token:issuer},{id:'member',role:'member',token:member}],
    invoiceConfig:{mint,destination,clock:()=>100_000,
      rpc:async method=>method==='getGenesisHash'?genesis:evidence}});
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const endpoint='http://127.0.0.1:'+server.address().port+'/api/devnet-invoices';
  async function request(tokenValue,body,status) {
    const headers=tokenValue?{authorization:'Bearer '+tokenValue}:{};
    if(body)headers['content-type']='application/json';
    const response=await fetch(endpoint,{headers,method:body?'POST':'GET',body:body?JSON.stringify(body):undefined});
    assert.equal(response.status,status);
    return response.json();
  }
  await request(null,null,401);
  await request(member,{type:'create',payer,amount:'100'},403);
  await request(issuer,{type:'create',payer,amount:100},400);
  const invoice=await request(issuer,{type:'create',payer,amount:'100'},201);
  const claim={type:'verify',reference:invoice.reference,signature};
  await request(issuer,claim,400);
  evidence=confirmed(invoice);
  const [one,two]=await Promise.all([request(issuer,claim,200),request(issuer,claim,200)]);
  assert.deepEqual(one,two);
  assert.equal(one.state,'settled');
  assert.equal((await request(issuer,null,200)).invoices.length,1);
});
