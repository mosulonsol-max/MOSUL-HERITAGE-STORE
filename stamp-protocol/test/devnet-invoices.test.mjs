import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDevnetInvoices } from '../src/devnet-invoices.mjs';

const mint='3'.repeat(44), destination='4'.repeat(44), payer='5'.repeat(44);
const sig='6'.repeat(88), token='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const memo='MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
const genesis='EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';

test('Devnet invoices reject failed and mismatched payments and survive reopen', async t => {
  const directory=mkdtempSync(join(tmpdir(),'qstamp-invoices-'));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  let tx;
  const options={path:join(directory,'test.sqlite'),mint,destination, clock:()=>10_000,
    rpc:async method=>method==='getGenesisHash'?genesis:tx};
  let journal=openDevnetInvoices(options);
  const invoice=journal.create('merchant',{payer,amount:'100'});
  const balances=amount=>[{accountIndex:1,mint,programId:token,uiTokenAmount:{amount,decimals:6}}];
  const transfer={programId:token,parsed:{type:'transferChecked',info:{
    mint,destination,authority:payer,tokenAmount:{amount:'100',decimals:6}}}};
  tx={blockTime:10,meta:{err:{failed:true},preTokenBalances:balances('20'),postTokenBalances:balances('120')},
    transaction:{signatures:[sig],message:{accountKeys:[{pubkey:payer,signer:true},{pubkey:destination}],
      instructions:[{programId:memo,parsed:invoice.reference},transfer]}}};
  const claim={reference:invoice.reference,signature:sig};
  await assert.rejects(journal.verify('other',claim), /not found/);
  await assert.rejects(journal.verify('merchant',claim), /matching/);
  tx.meta.err=null;
  tx.meta.postTokenBalances=balances('119');
  await assert.rejects(journal.verify('merchant',claim), /matching/);
  tx.meta.postTokenBalances=balances('120');
  tx.blockTime=invoice.expires+1;
  await assert.rejects(journal.verify('merchant',claim), /matching/);
  tx.blockTime=10;
  const receipts=await Promise.all([journal.verify('merchant',claim),journal.verify('merchant',claim)]);
  assert.deepEqual(receipts[0],receipts[1]);
  assert.equal(receipts[0].state,'settled');
  const other=journal.create('merchant',{payer,amount:'100'});
  tx.transaction.message.instructions[0].parsed=other.reference;
  await assert.rejects(journal.verify('merchant',{...claim,reference:other.reference}), /already used/);
  journal.close();
  journal=openDevnetInvoices(options);
  try { assert.deepEqual(await journal.verify('merchant',claim),receipts[0]); }
  finally { journal.close(); }
});
