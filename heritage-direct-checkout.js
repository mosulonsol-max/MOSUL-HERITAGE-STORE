'use strict';
// Only the production signed readiness response can expose the form.
(() => {
 const api='https://mosul-heritage-sale-api.onrender.com';
 const $=id=>document.getElementById(id);
 const root=$('direct-order'), note=$('direct-note');
 if(!root||!note)return;
 let ready=null, invoice=null, recovery=null;
 const validAddress={
  SOL:x=>/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x),
  BTC:x=>/^bc1p[023456789acdefghjklmnpqrstuvwxyz]{58}$/.test(x),
  ETH:x=>/^0x[0-9a-fA-F]{40}$/.test(x),
 };
 const precision={SOL:9,BTC:8,ETH:18};
 const validInvoiceAmount=x=>{
  if (!Object.hasOwn(precision,x.asset) || typeof x.amount!=='string' ||
      !/^\d{1,8}(?:\.\d{1,18})?$/.test(x.amount) ||
      typeof x.amount_minor!=='string' || !/^[1-9]\d{0,26}$/.test(x.amount_minor)) return false;
  const [whole,sub='']=x.amount.split('.');
  return sub.length<=precision[x.asset] &&
    BigInt(whole+sub.padEnd(precision[x.asset],'0'))===BigInt(x.amount_minor);
 };
 const readValid=x=>x&&validInvoiceAmount(x)&&validAddress[x.asset](x.recipient)&&
  Number.isFinite(Date.parse(x.expires_at_utc))&&/^[A-Za-z0-9_-]{24}$/.test(x.order_id)&&/^[A-Za-z0-9_-]{43}$/.test(x.access)&&/^[a-f0-9]{64}$/.test(x.invoice_marker);
 const choose=(en,ar)=>document.documentElement.lang==='ar'?ar:en;
 const status=(en,ar)=>{note.textContent=choose(en,ar);};
 const auth=order=>({Authorization:'Bearer '+(order??invoice).access});
 const pack=order=>order.order_id+'.'+order.access;
 const request=async(path,body,headers={})=>{
   const opts={cache:'no-store',credentials:'omit',redirect:'error',headers};
   if(body!==undefined){opts.method='POST';opts.headers={...headers,'Content-Type':'application/json'};opts.body=JSON.stringify(body);}
   const r=await fetch(api+path,opts);
   if(!r.ok)throw new Error(String(r.status));
   return r;
 };
 const pending=()=>!recovery&&invoice&&Date.now()<Date.parse(invoice.expires_at_utc)&&!$('direct-txid').value;
 const showInvoice=()=>{
   $('direct-invoice').hidden=false;
   $('direct-details').textContent=[
    invoice.amount+' '+invoice.asset, invoice.network_label, invoice.recipient,
    choose('Invoice reference: ','رمز الفاتورة: ')+invoice.invoice_marker,
    choose('Expiry (UTC): ','انتهاء السعر (UTC): ')+invoice.expires_at_utc,
    choose('Reference: ','المصدر: ')+invoice.source+' · '+invoice.rate_time_utc,
   ].join('\n');
   $('direct-create').hidden=true;
   $('direct-save-code').value=pack(invoice);
   const sol=$('direct-sol-pay'), wallet=$('direct-wallet-pay');
   sol.hidden=invoice.asset!=='SOL'||!pending();
   wallet.hidden=invoice.asset==='SOL'||!pending();
   if(invoice.asset==='SOL') {
     const query=new URLSearchParams({amount:invoice.amount,memo:'heritage:'+invoice.invoice_marker,label:'Heritage'});
     sol.href='solana:'+invoice.recipient+'?'+query.toString();
   }
 };
 $('direct-sol-pay').addEventListener('click',event=>{if(!pending())event.preventDefault();});
 $('direct-wallet-pay').addEventListener('click',async()=>{
   if(!pending())return;
   const button=$('direct-wallet-pay');
   button.disabled=true;
   try {
     let txid;
     if(invoice.asset==='ETH') {
       const provider=window.ethereum??window.okxwallet?.ethereum??window.okxwallet;
       if(!provider?.request)throw new Error();
       const [from]=await provider.request({method:'eth_requestAccounts'});
       if(await provider.request({method:'eth_chainId'})!=='0x1'||!validAddress.ETH(from)||
          from.toLowerCase()===invoice.recipient.toLowerCase()||!pending())throw new Error();
       txid=await provider.request({method:'eth_sendTransaction',params:[{
         from,to:invoice.recipient,value:'0x'+BigInt(invoice.amount_minor).toString(16),
         data:'0x'+invoice.invoice_marker,chainId:'0x1',
       }]});
       if(!/^0x[0-9a-fA-F]{64}$/.test(txid))throw new Error();
     } else if(invoice.asset==='BTC') {
       const provider=window.okxwallet?.bitcoin;
       if(!provider?.connect||!provider?.send)throw new Error();
       const account=await provider.connect(), from=account.address;
       if(!/^(?:bc1[ac-hj-np-z02-9]{11,87}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/.test(from)||
          from===invoice.recipient||!pending())throw new Error();
       const response=await provider.send({
         from,to:invoice.recipient,value:invoice.amount,memo:invoice.invoice_marker,memoPos:1,
       });
       txid=response.txhash;
       if(!/^[0-9a-fA-F]{64}$/.test(txid))throw new Error();
     } else throw new Error();
     $('direct-txid').value=txid;
     button.hidden=true;
     try{sessionStorage.setItem('heritage-genesis-tx-v1:'+invoice.order_id,txid);}catch{}
     $('direct-check').requestSubmit();
   } catch {
     status('Wallet did not return a transaction reference. If you approved anything, check wallet history before trying again.',
            'لم تُرجع المحفظة مرجع المعاملة. إذا وافقت على الدفع، راجع سجل المحفظة قبل إعادة المحاولة.');
   } finally {button.disabled=false;}
 });
 (async()=>{
   try {
    const data=await (await request('/direct/readiness')).json();
    if(data.orders_enabled!==true||data.payment_enabled!==true||data.delivery_probe!=='verified'||
      data.product_id!=='MOSUL-GENESIS-000001'||data.price_usd!=='100.00'||!(/^[a-f0-9]{64}$/.test(data.terms_sha256)))return;
    ready=data;root.hidden=false;
    for(const [selector,en,ar] of [['strong','Direct purchase open','الشراء المباشر متاح'],['span','Pay only from an issued invoice.','ادفع فقط باستخدام فاتورة صادرة من الموقع.']]){
      const el=$('checkout-status').querySelector(selector);el.dataset.en=en;el.dataset.ar=ar;el.textContent=choose(en,ar);
    }
    try{const remembered=JSON.parse(sessionStorage.getItem('heritage-genesis-order-v1'));
      if(remembered?.terms===data.terms_sha256&&readValid(remembered.invoice)){invoice=remembered.invoice;
       $('direct-txid').value=sessionStorage.getItem('heritage-genesis-tx-v1:'+invoice.order_id)||'';showInvoice();}
    }catch{}
   }catch{} // Stay closed whenever availability cannot be independently read.
 })();
 $('direct-create').addEventListener('submit',async event=>{
  event.preventDefault();
  if(!ready||!$('direct-accept').checked||invoice)return;
  $('direct-submit').disabled=true;
  try{
   invoice=await(await request('/direct/orders',{currency:$('direct-currency').value,terms_sha256:ready.terms_sha256})).json();
   if(!readValid(invoice))throw new Error();
   try{sessionStorage.setItem('heritage-genesis-order-v1', JSON.stringify({terms:ready.terms_sha256,invoice}));}catch{}
   showInvoice();status('Use only a compatible wallet that includes the invoice reference. Do not make a plain transfer.','استخدم فقط محفظة تدعم تضمين رمز الفاتورة في المعاملة. لا ترسل حوالة عادية.');
  }catch{invoice=null;status('No invoice was issued. Do not send funds.','لم تصدر فاتورة. لا ترسل أي مبلغ.');}
  finally{$('direct-submit').disabled=false;}
 });
 $('direct-recover').addEventListener('submit',async event=>{
  event.preventDefault();
  if(!ready)return;
  const field=$('direct-recovery-code');
  const input=field.value.trim();
  if(!/^[A-Za-z0-9_-]{24}\.[A-Za-z0-9_-]{43}$/.test(input)){
   status('Check your private order code.','تحقق من رمز الطلب الخاص.');return;
  }
  const [order_id,access]=input.split('.');
  const order={order_id,access};
  try {
   const r=await(await request('/direct/orders/'+order_id+'/receipt',undefined,auth(order))).json();
   if(r.status!=='verified'||r.order_id!==order_id||r.product!=='MOSUL-GENESIS-000001')throw new Error();
   recovery=order;field.value='';
   $('direct-create').hidden=true;$('direct-recover').hidden=true;$('direct-invoice').hidden=false;
   $('direct-details').hidden=true;$('direct-check').hidden=true;
   $('direct-sol-pay').hidden=true;$('direct-wallet-pay').hidden=true;
   $('direct-save-code').value=pack(order);
   const receipt=$('direct-paid-receipt');
   receipt.textContent=r.product+' · '+r.reference_usd+' USD · '+r.amount+' '+r.asset+' · '+r.settled_at;
   receipt.hidden=false;$('direct-download').hidden=false;
   status('Paid order restored. Your download is ready.','تم استرجاع الطلب المدفوع والملف جاهز للتنزيل.');
  } catch {
   status('No paid order was found for this code. If you sent payment, do not pay again.',
          'لم نجد طلبًا مدفوعًا لهذا الرمز. إذا أرسلت دفعة، لا تدفع مرة ثانية.');
  }
 });
 $('direct-check').addEventListener('submit',async event=>{
  event.preventDefault();
  if(!invoice)return;
  const txid=$('direct-txid').value.trim();
  const path='/direct/orders/'+invoice.order_id;
  $('direct-verify').disabled=true;
  try{
   await request(path+'/observe',{txid},auth());
   await request(path+'/confirm',{txid},auth());
   $('direct-download').hidden=false; status('Verified. Your download is ready.','تم تأكيد الدفع. ملف التنزيل جاهز.');
  }catch{status('Payment is not verified yet. If you already sent it, do not pay again.','لم تتأكد الدفعة بعد. إذا أرسلت المبلغ، لا تدفع مرة ثانية.');}
  finally{$('direct-verify').disabled=false;}
 });
 $('direct-download').addEventListener('click',async()=>{
  const order=recovery??invoice;
  if(!order)return;
  try{
   const data=await(await request('/direct/orders/'+order.order_id+'/download',undefined,auth(order))).blob();
   const href=URL.createObjectURL(data), a=document.createElement('a');
   a.href=href;a.download='Genesis-000001.zip';a.click();
   window.setTimeout(()=>URL.revokeObjectURL(href),1000);
  }catch{status('Download is not available yet.','التنزيل غير متاح بعد.');}
 });
})();
