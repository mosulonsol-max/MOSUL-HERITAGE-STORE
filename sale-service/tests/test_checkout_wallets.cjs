const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');
const {join}=require('node:path');
const source=readFileSync(join(__dirname,'../../heritage-direct-checkout.js'),'utf8');

async function setup(asset,provider,open=true,receipt=null){
  const fields=new Map(), calls=[];
  const field=id=>{
    if(!fields.has(id))fields.set(id,{dataset:{},events:{},value:'',hidden:true,
      querySelector:sub=>field(id+sub),addEventListener(kind,fn){this.events[kind]=fn;},
      requestSubmit(){calls.push('verify');}});
    return fields.get(id);
  };
  const addresses={ETH:'0x'+'a'.repeat(40),SOL:'A'.repeat(32),BTC:'bc1p'+'q'.repeat(58)};
  const precision={ETH:18,SOL:9,BTC:8};
  const emailLessOrder={asset,recipient:addresses[asset],amount:'0.1',amount_minor:'1'+'0'.repeat(precision[asset]-1),
    order_id:'q'.repeat(24),access:'g'.repeat(43),invoice_marker:'a'.repeat(64),
    expires_at_utc:new Date(Date.now()+120000).toISOString()};
  field('direct-accept').checked=true;
  field('direct-currency').value=asset;
  vm.runInNewContext(source,{
    document:{getElementById:field,documentElement:{lang:'en'}},window:provider,
    URLSearchParams,sessionStorage:{getItem:()=>null,setItem:()=>{}},
    fetch:async (url,opts)=>{
      if(url.endsWith('/receipt')){
        calls.push({url,auth:opts.headers.Authorization});
        return {ok:!!receipt,json:async()=>receipt};
      }
      return {ok:true,json:async()=>url.endsWith('readiness')?
      {orders_enabled:open,payment_enabled:open,delivery_probe:'verified',product_id:'MOSUL-GENESIS-000001',
       price_usd:'100.00',terms_sha256:'d'.repeat(64)}:emailLessOrder};},
  });
  await new Promise(resolve=>setImmediate(resolve));
  if(!receipt)await field('direct-create').events.submit({preventDefault(){}});
  return {field,calls,order:emailLessOrder};
}
test('SOL URI contains the exact memo and quote',async()=>{
  const {field,order}=await setup('SOL',{});
  assert.equal(field('direct-sol-pay').hidden,false);
  assert.equal(field('direct-wallet-pay').hidden,true);
  const uri=new URL(field('direct-sol-pay').href);
  assert.equal(uri.protocol,'solana:');
  assert.equal(uri.pathname,order.recipient);
  assert.equal(uri.searchParams.get('memo'),'heritage:'+order.invoice_marker);
  assert.equal(uri.searchParams.get('amount'),order.amount);
});
test('ETH uses mainnet, an exact integer amount and the quote marker; then checks receipt',async()=>{
  let params;
  let chain='0xaa36a7';
  const window={ethereum:{request:async req=>{
    if(req.method==='eth_chainId')return chain;
    if(req.method==='eth_requestAccounts')return ['0x'+'b'.repeat(40)];
    params=req.params[0];return '0x'+'b'.repeat(64);
  }}};
  const {field,order,calls}=await setup('ETH',window);
  await field('direct-wallet-pay').events.click();
  assert.equal(params,undefined);
  chain='0x1';
  await field('direct-wallet-pay').events.click();
  assert.equal(params.to,order.recipient);
  assert.equal(params.data,'0x'+order.invoice_marker);
  assert.equal(BigInt(params.value),BigInt(order.amount_minor));
  assert.deepEqual(calls,['verify']);
  await field('direct-wallet-pay').events.click();
  assert.deepEqual(calls,['verify']);
});
test('BTC calls the memo-capable wallet method and checks the returned receipt',async()=>{
  let args;
  const from='bc1p'+'r'.repeat(58);
  const {field,order,calls}=await setup('BTC',{okxwallet:{bitcoin:{
    connect:async()=>({address:from}),send:async x=>{args=x;return {txhash:'b'.repeat(64)};}
  }}});
  await field('direct-wallet-pay').events.click();
  assert.equal(args.from,from);
  assert.equal(args.to,order.recipient);
  assert.equal(args.value,order.amount);
  assert.equal(args.memo,order.invoice_marker);
  assert.equal(args.memoPos,1);
  assert.deepEqual(calls,['verify']);
});
test('parked site does not show a payment control',async()=>{
  const {field}=await setup('BTC',{},false);
  assert.equal(field('direct-order').hidden,true);
  assert.equal(field('direct-wallet-pay').hidden,true);
});

test('restores paid order using header not a URL credential',async()=>{
  const receipt={status:'verified',order_id:'q'.repeat(24),product:'MOSUL-GENESIS-000001',
    reference_usd:'100.00',amount:'0.1',asset:'ETH',settled_at:'2026-12-08T15:00:00Z'};
  const {field,calls}=await setup('ETH',{},true,receipt);
  field('direct-recovery-code').value='q'.repeat(24)+'.'+'g'.repeat(43);
  await field('direct-recover').events.submit({preventDefault(){}});
  assert.equal(field('direct-recovery-code').value,'');
  assert.equal(field('direct-download').hidden,false);
  assert.equal(field('direct-wallet-pay').hidden,true);
  assert.match(field('direct-paid-receipt').textContent,/100.00 USD/);
  assert.equal(calls.length,1);
  assert.match(calls[0].url,/\/direct\/orders\/q{24}\/receipt$/);
  assert.equal(calls[0].auth,'Bearer '+'g'.repeat(43));
});
