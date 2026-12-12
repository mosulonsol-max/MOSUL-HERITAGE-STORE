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

export function createReviewRpc(providers = endpoints.map(endpoint=>createRpc(endpoint,{timeoutMs:4500})), now=()=>performance.now()) {
  let active=0, failures=0, redirects=0, recovered=0;
  const pool=[...new Set(providers)].map(call=>({
    call, until:0, strikes:0, probe:false, chain:null, history:new Map(), slow:new Map(), epoch:0,
  }));
  async function invoke(method,input) {
    const params=validateReviewRequest(method,input);
    if (!params) throw Error('Invalid review request');
    if(active>=12) throw Error('Review service is busy');
    active++;
    try {
      const slow=p=>(p.slow.get(method)??0)>now();
      const ordered=pool.slice().sort((a,b)=>Number(slow(a))-Number(slow(b)));
      if(ordered[0]!==pool[0]) redirects++;
      for(const p of ordered){
        if(p.until>now() || p.probe) continue;
        const epoch=p.epoch;
        const probe=!!p.strikes;
        let chainVerified=false;
        p.probe=probe;
        try {
          if(!p.chain || p.chain.expires<=now()){
            p.chain={expires:now()+60000,pending:p.call('getGenesisHash')};
          }
          if(await p.chain.pending!==genesis) throw Error('Unexpected Mainnet genesis');
          if(epoch!==p.epoch) continue;
          chainVerified=true;
          const start=now();
          const value=method==='getGenesisHash'?genesis:await p.call(method,params);
          if(epoch!==p.epoch) continue;
          if(method==='getBlockHeight' && (!Number.isSafeInteger(value)||value<0)) throw Error('Invalid height');
          if(probe) recovered++;
          p.strikes=0;
          const samples=[...(p.history.get(method)??[]),now()-start].slice(-3);
          p.history.set(method,samples);
          const [a,b,c]=samples;
          if(a<b && b<c && c+(c-a)/2>=4500) p.slow.set(method,now()+30000);
          else p.slow.delete(method);
          return value;
        } catch {
          if(epoch!==p.epoch) continue;
          failures++;
          // Parameter-dependent failures must never quarantine a shared provider.
          if(chainVerified && params.length && !["getBlockHeight","getEpochInfo","getLatestBlockhash"].includes(method)) continue;
          p.epoch++;
          p.chain=null;
          p.history.clear();
          p.slow.clear();
          p.until=now()+1000*2**Math.min(p.strikes++,5);
        } finally { if(probe) p.probe=false; }
      }
      throw Error('Solana Mainnet RPC temporarily unavailable');
    } finally { active--; }
  }
  invoke.health=()=>({failures,redirects,recovered,quarantined:pool.filter(p=>p.until>now()).length});
  return invoke;
}
