import assert from 'node:assert/strict';
import test from 'node:test';
import { createConsensusRpc } from '../src/rpc.mjs';
import { openDevnetInvoices } from '../src/devnet-invoices.mjs';

test('invoice settlement fails closed when RPC evidence is absent, conflicting or unavailable', async () => {
 const genesis='EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
 let mode='empty';
 const rpc=createConsensusRpc(['https://one.example','https://two.example'], {
  fetcher: async (url, options) => {
   const req=JSON.parse(options.body);
   if(mode==='offline' && url.hostname==='two.example') throw Error('offline');
   const result=req.method==='getGenesisHash' ? genesis :
    mode==='conflict' && url.hostname==='two.example' ? {transaction:{signatures:[]}} : null;
   return {ok:true,json:async()=>({jsonrpc:'2.0',id:req.id,result})};
  }
 });
 const journal=openDevnetInvoices({path:':memory:',mint:'3'.repeat(44),destination:'4'.repeat(44),rpc,clock:()=>10000});
 try {
  const invoice=journal.create('merchant',{payer:'5'.repeat(44),amount:'100'});
  const claim={reference:invoice.reference,signature:'6'.repeat(88)};
  for(const [state,expected] of [['empty',/matching/],['conflict',/disagrees/],['offline',/offline/]]) {
   mode=state;
   await assert.rejects(journal.verify('merchant',claim),expected);
   const [stored]=journal.list('merchant');
   assert.equal(stored.state,'awaiting-transfer');
   assert.equal(stored.signature,null);
  }
 } finally {journal.close();}
});
