import { createRpc } from './rpc.mjs';
import { decodeWallet } from './telorith-launch-evidence.mjs';

const options = Object.freeze({ commitment: 'confirmed' });
const genesis = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const endpoints = ['https://api.mainnet-beta.solana.com','https://solana-rpc.publicnode.com'];

function pubkey(value) {
  try { decodeWallet(value); return true; } catch { return false; }
}
function wire(value, unsigned = false) {
  if (typeof value !== 'string' || value.length > 1660 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return false;
  const bytes = Buffer.from(value,'base64');
  if (!bytes.length || bytes.toString('base64') !== value) return false;
  if (!unsigned) return true;
  // V1 places its two signatures after the message. Legacy and V0 put them first.
  if (bytes[0] === 0x81) {
    return bytes[1] === 2 && bytes.length > 130 && bytes.subarray(-128).every(byte => byte === 0);
  }
  return bytes[0] === 2 && bytes.length > 129 && bytes.subarray(1,129).every(byte => byte === 0);
}

export function validateReviewRequest(method, params) {
  if (!Array.isArray(params)) return null;
  switch (method) {
    case 'getGenesisHash':
    case 'getLatestBlockhash':
    case 'getBlockHeight':
      return method==='getGenesisHash' ? [] : [options];
    case 'getMinimumBalanceForRentExemption':
      return [82,165].includes(params[0]) ? [params[0],options] : null;
    case 'getEpochInfo':
      return [{commitment:'finalized'}];
    case 'getAccountInfo':
      return pubkey(params[0]) && Number.isSafeInteger(params[1]?.minContextSlot) && params[1].minContextSlot >= 0
        ? [params[0],{commitment:'finalized',encoding:'base64',minContextSlot:params[1].minContextSlot}] : null;
    case 'getBalance': {
      const minimum=params[1]?.minContextSlot;
      return pubkey(params[0]) && (minimum===undefined || Number.isSafeInteger(minimum) && minimum>=0)
        ? [params[0],{...options,...(minimum===undefined ? {} : {minContextSlot:minimum})}] : null;
    }
    case 'getFeeForMessage':
      return wire(params[0]) ? [params[0],options] : null;
    case 'simulateTransaction': {
      const addresses=params[1]?.accounts?.addresses;
      return wire(params[0],true) && Array.isArray(addresses) && addresses.length===5 && addresses.every(pubkey)
        ? [params[0],{...options,encoding:'base64',sigVerify:false,accounts:{encoding:'base64',addresses}}] : null;
    }
    default:
      return null;
  }
}

export function createReviewRpc(providers = endpoints.map(endpoint=>createRpc(endpoint,{timeoutMs:4500}))) {
  let active=0;
  const verified=new WeakMap();
  return async (method,params)=>{
    if(active>=12) throw Error('Review service is busy');
    active++;
    try {
      for(const provider of providers){
        try {
          const cached=verified.get(provider);
          if(!cached || cached.expires<=Date.now()){
            const pending=provider('getGenesisHash').then(value=>{
              if(value!==genesis) throw Error('Unexpected Mainnet genesis');
              return value;
            });
            const entry={pending,expires:Date.now()+60_000};
            verified.set(provider,entry);
            pending.catch(()=>{if(verified.get(provider)===entry) verified.delete(provider);});
          }
          await verified.get(provider).pending;
          return method==='getGenesisHash' ? genesis : await provider(method,params);
        } catch { /* Try the next pinned read-only RPC. */ }
      }
      throw Error('Solana Mainnet RPC temporarily unavailable');
    } finally { active--; }
  };
}
