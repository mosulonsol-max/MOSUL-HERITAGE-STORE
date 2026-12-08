'use strict';
// Only the production signed readiness response can expose the form.
(() => {
 const api='https://mosul-heritage-sale-api.onrender.com';
 const $=id=>document.getElementById(id);
 const root=$('direct-order'), note=$('direct-note');
 if(!root||!note)return;
 let ready=null, invoice=null;
 const readValid=x=>x&&/^[A-Za-z0-9_-]{24}$/.test(x.order_id)&&/^[A-Za-z0-9_-]{43}$/.test(x.access)&&/^[a-f0-9]{64}$/.test(x.invoice_marker);
 const choose=(en,ar)=>document.documentElement.lang==='ar'?ar:en;
 const status=(en,ar)=>{note.textContent=choose(en,ar);};
 const auth=()=>({Authorization:'Bearer '+invoice.access});
 const request=async(path,body,headers={})=>{
   const opts={cache:'no-store',credentials:'omit',redirect:'error',headers};
   if(body!==undefined){opts.method='POST';opts.headers={...headers,'Content-Type':'application/json'};opts.body=JSON.stringify(body);}
   const r=await fetch(api+path,opts);
   if(!r.ok)throw new Error(String(r.status));
   return r;
 };
 const showInvoice=()=>{
   $('direct-invoice').hidden=false;
   $('direct-details').textContent=[
    invoice.amount+' '+invoice.asset, invoice.network_label, invoice.recipient,
    choose('Invoice reference: ','رمز الفاتورة: ')+invoice.invoice_marker,
    choose('Expiry (UTC): ','انتهاء السعر (UTC): ')+invoice.expires_at_utc,
    choose('Reference: ','المصدر: ')+invoice.source+' · '+invoice.rate_time_utc,
   ].join('\n');
   $('direct-create').hidden=true;
 };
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
      if(remembered?.terms===data.terms_sha256&&readValid(remembered.invoice)){invoice=remembered.invoice;showInvoice();}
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
  if(!invoice)return;
  try{
   const data=await(await request('/direct/orders/'+invoice.order_id+'/download',undefined,auth())).blob();
   const href=URL.createObjectURL(data), a=document.createElement('a');
   a.href=href;a.download='Genesis-000001.zip';a.click();
   window.setTimeout(()=>URL.revokeObjectURL(href),1000);
  }catch{status('Download is not available yet.','التنزيل غير متاح بعد.');}
 });
})();
