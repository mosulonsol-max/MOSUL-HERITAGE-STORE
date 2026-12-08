export function createRpc(endpoint,{timeoutMs=10000,fetcher=fetch}={}){
 const url=new URL(endpoint); if(url.protocol!=='https:' && !(url.protocol==='http:'&&['localhost','127.0.0.1'].includes(url.hostname))) throw Error('insecure RPC');
 let id=0;
 return async(method,params=[])=>{
 const requestId=++id;
 const response=await fetcher(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:requestId,method,params}),signal:AbortSignal.timeout(timeoutMs)});
 if(!response.ok) throw Error('RPC HTTP '+response.status);
 const data=await response.json();
 if(data.id!==requestId || data.error || !Object.hasOwn(data,'result')) throw Error('RPC response rejected');
 return data.result;
 };
}
