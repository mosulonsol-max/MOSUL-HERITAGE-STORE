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
const termsSha='3c4e37e70a949c7d57fde1c3748ec5a446b74176128b3a03f0f40bb789664f4a';
const routingSha='3d70d9e6d120e69287d3a6a5a1edee935dadf8b03a39dfec36789ba4a4a70b73';
const valid = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)
  && un58(address).length === 32 && /^[a-f0-9]{24}$/.test(nonce)
  && Number.isFinite(expiresAt) && new Date(expiresAt).toISOString() === expiry;
const message = [
  'Heritage | Seller direct-sale authorization | v1',
  'Site: https://mosulonsol-max.github.io/MOSUL-HERITAGE-STORE/',
  'Record: ' + scope,
  'Seller signing wallet: ' + address,
  'Fixed price: USD 100.00',
  'Networks: SOL/Solana mainnet; BTC/Bitcoin mainnet; ETH/Ethereum mainnet',
  'Terms SHA-256: ' + termsSha,
  'Receiving configuration SHA-256: ' + routingSha,
  'Challenge: ' + nonce,
  'Expires (UTC): ' + expiry,
  'I authorize these exact terms and previously approved receiving configuration for the direct sale of Genesis 000001, subject to independent release checks.',
  'This message does not activate checkout, move funds, or waive consumer rights.'
].join('\n');
const status = value => { $('status').textContent = value; };
let provider = null;
const current = () => valid && Date.now() < expiresAt;
if (current()) {
  $('message').textContent=message;
  $('accept').addEventListener('change',()=>{
    $('connect').disabled=!$('accept').checked;
    if (!$('accept').checked) {provider=null; $('sign').disabled=true;}
  });
} else status('رابط التحقق ناقص أو انتهت صلاحيته.');
$('connect').addEventListener('click',async()=>{
  $('sign').disabled=true; $('copy').disabled=true; $('proof').value='';
  try {
    if (!current()) throw Error('انتهت صلاحية الرابط.');
    if (!$('accept').checked) throw Error('راجع نسخة الشروط المرفقة أولًا.');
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
    if (!$('accept').checked) throw Error('راجع نسخة الشروط المرفقة أولًا.');
    if (!current() || !provider || provider.publicKey?.toString()!==address) throw Error('أعد الربط بالمحفظة المطابقة.');
    const bytes=enc.encode(message);
    const result=await provider.signMessage(bytes,'utf8');
    const signature=result?.signature;
    if (!(signature instanceof Uint8Array) || signature.length!==64) throw Error('لم يصل توقيع صالح.');
    const key=await crypto.subtle.importKey('raw',un58(address),{name:'Ed25519'},false,['verify']);
    if (!await crypto.subtle.verify({name:'Ed25519'},key,signature,bytes) || !current()) throw Error('تعذّر إثبات التحكم بالمحفظة.');
    $('proof').value=JSON.stringify({version:1,purpose:'seller-direct-sale',network:'solana',asset:scope,address,challenge:nonce,expires:expiry,terms_sha256:termsSha,routing_sha256:routingSha,signature:b58(signature)},null,2);
    $('copy').disabled=false; status('تم التحقق على جهازك. انسخ الإثبات وأرسله في المحادثة الخاصة.');
  } catch(e) { status(e.message); } finally { $('sign').disabled=!current()||!provider; }
});
$('copy').addEventListener('click',async()=>{
  if (!$('proof').value) return;
  try { await navigator.clipboard.writeText($('proof').value); status('تم نسخ الإثبات.'); }
  catch { status('إذا تعذّر النسخ، حدّد النص في المربع وانسخه يدويًا.'); }
});
