'use strict';
const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const enc = new TextEncoder();
const $ = id => document.getElementById(id);
function b58(bytes) {
  if (!(bytes instanceof Uint8Array)) throw Error('Invalid bytes');
  let zeroes=0; while(zeroes<bytes.length && bytes[zeroes]===0) zeroes++;
  const digits=[];
  for(let i=zeroes;i<bytes.length;i++){
    let carry=bytes[i];
    for(let j=0;j<digits.length;j++){carry+=digits[j]*256;digits[j]=carry%58;carry=Math.floor(carry/58);}
    while(carry>0){digits.push(carry%58);carry=Math.floor(carry/58);}
  }
  return '1'.repeat(zeroes)+digits.reverse().map(d=>ALPHABET[d]).join('');
}
function un58(value) {
  if(typeof value!=='string' || !value.length) throw Error('Invalid public key');
  let zeroes=0;while(zeroes<value.length && value[zeroes]==='1')zeroes++;
  const out=[];
  for(let i=zeroes;i<value.length;i++){
    let carry=ALPHABET.indexOf(value[i]);if(carry<0)throw Error('Invalid base58');
    for(let j=0;j<out.length;j++){carry+=out[j]*58;out[j]=carry&255;carry>>=8;}
    while(carry>0){out.push(carry&255);carry>>=8;}
  }
  return Uint8Array.from([...new Array(zeroes).fill(0),...out.reverse()]);
}

const params = new URLSearchParams(location.hash.slice(1));
const address = params.get('wallet') || '';
const nonce = params.get('challenge') || '';
const expiry = params.get('expires') || '';
const expiresAt = Date.parse(expiry);
const scope='MOSUL-GENESIS-000001';
const valid = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)
  && un58(address).length === 32 && /^[a-f0-9]{24}$/.test(nonce)
  && Number.isFinite(expiresAt) && new Date(expiresAt).toISOString() === expiry;
const message = [
  'Heritage | Solana wallet control proof | v1',
  'Site: https://mosulonsol-max.github.io/MOSUL-HERITAGE-STORE/',
  'Record: ' + scope,
  'Wallet: ' + address,
  'Challenge: ' + nonce,
  'Expires (UTC): ' + expiry,
  'I confirm that I control this wallet and request that Heritage associate it with the initial-holder record for this work.',
  'This is a message only. It does not approve a transaction, payment, transfer, spending permission, or change of legal title.'
].join('\n');
const status = value => { $('status').textContent = value; };
let provider = null;
const current = () => valid && Date.now() < expiresAt;
if (current()) {
  $('message').textContent=message;
  $('connect').disabled=false;
} else status('رابط التحقق ناقص أو انتهت صلاحيته.');
$('connect').addEventListener('click',async()=>{
  $('sign').disabled=true; $('copy').disabled=true; $('proof').value='';
  try {
    if (!current()) throw Error('انتهت صلاحية الرابط.');
    const wallet = window.okxwallet?.solana || window.phantom?.solana;
    if (!wallet?.connect || !wallet?.signMessage) throw Error('افتح الرابط داخل متصفح OKX Wallet، أو في متصفح عليه إضافة OKX Wallet.');
    const result=await wallet.connect();
    if ((result?.publicKey?.toString()||wallet.publicKey?.toString())!==address)
      throw Error('المحفظة المتصلة لا تطابق العنوان المطلوب.');
    provider=wallet; $('sign').disabled=false;
    status('العنوان مطابق. راجع النص ثم اختر توقيع الرسالة.');
  } catch(e) { provider=null; status(e.message); }
});
$('sign').addEventListener('click',async()=>{
  $('sign').disabled=true; $('copy').disabled=true; $('proof').value='';
  try {
    if (!current() || !provider || provider.publicKey?.toString()!==address) throw Error('أعد الربط بالمحفظة المطابقة.');
    const bytes=enc.encode(message);
    const result=await provider.signMessage(bytes,'utf8');
    const signature=result?.signature;
    if (!(signature instanceof Uint8Array) || signature.length!==64) throw Error('لم يصل توقيع صالح.');
    const key=await crypto.subtle.importKey('raw',un58(address),{name:'Ed25519'},false,['verify']);
    if (!await crypto.subtle.verify({name:'Ed25519'},key,signature,bytes) || !current()) throw Error('تعذّر إثبات التحكم بالمحفظة.');
    $('proof').value=JSON.stringify({version:1,network:'solana',asset:scope,address,challenge:nonce,expires:expiry,signature:b58(signature)},null,2);
    $('copy').disabled=false; status('تم التحقق على جهازك. انسخ الإثبات وأرسله في المحادثة الخاصة.');
  } catch(e) { status(e.message); } finally { $('sign').disabled=!current()||!provider; }
});
$('copy').addEventListener('click',async()=>{
  if (!$('proof').value) return;
  try { await navigator.clipboard.writeText($('proof').value); status('تم نسخ الإثبات.'); }
  catch { status('إذا تعذّر النسخ، حدّد النص في المربع وانسخه يدويًا.'); }
});
