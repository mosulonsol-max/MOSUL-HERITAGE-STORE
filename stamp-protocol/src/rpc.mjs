export function createRpc(endpoint,{timeoutMs=10000,fetcher=fetch}={}) {
 const url=new URL(endpoint);
 if(url.protocol!=='https:' && !(url.protocol==='http:'&&['localhost','127.0.0.1'].includes(url.hostname))) throw Error('insecure RPC');
 if(url.username||url.password||url.hash||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>120000||typeof fetcher!=='function') throw Error('invalid RPC configuration');
 let id=0;
 return async(method,params=[])=>{
  if(typeof method!=='string'||!method||!Array.isArray(params)) throw Error('invalid RPC request');
  const requestId=++id;
  const response=await fetcher(url,{method:'POST',redirect:'error',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:requestId,method,params}),signal:AbortSignal.timeout(timeoutMs)});
  if(!response.ok) throw Error('RPC HTTP '+response.status);
  const data=await response.json();
  if(!data||Array.isArray(data)||data.jsonrpc!=='2.0'||data.id!==requestId||Object.hasOwn(data,'error')||!Object.hasOwn(data,'result')) throw Error('RPC response rejected');
  return data.result;
 };
}

/** Require unanimous JSON-RPC evidence; no fallback to a single provider. */
export function createConsensusRpc(endpoints, options = {}) {
 const urls = endpoints.map(endpoint => new URL(endpoint));
 if(urls.length < 2 || new Set(urls.map(url => url.hostname)).size !== urls.length)
  throw Error('Independent RPC hosts required');
 const providers = urls.map(url => createRpc(url, options));
 const canonical = value => {
  if(Array.isArray(value)) return value.map(canonical);
  if(value !== null && typeof value === 'object')
   return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
 };
 return async (method, params = []) => {
  const results = await Promise.all(providers.map(rpc => rpc(method, params)));
  const expected = JSON.stringify(canonical(results[0]));
  if(results.some(result => JSON.stringify(canonical(result)) !== expected))
   throw Error('Independent RPC evidence disagrees');
  return results[0];
 };
}
