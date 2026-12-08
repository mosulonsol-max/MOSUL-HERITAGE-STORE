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
