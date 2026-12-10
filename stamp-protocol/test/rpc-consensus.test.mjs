import test from 'node:test';
import assert from 'node:assert/strict';
import { createConsensusRpc } from '../src/rpc.mjs';
const endpoints = ['https://a.example','https://b.example'];
function mock(a,b) {
 return async (url, request) => {
  const {id} = JSON.parse(request.body);
  const result = url.hostname === 'a.example' ? a : b;
  if(result instanceof Error) throw result;
  return {ok:true,json:async()=>({jsonrpc:'2.0',id,result})};
 };
}
test('consensus accepts equivalent evidence despite key ordering',async()=>{
 const rpc=createConsensusRpc(endpoints,{fetcher:mock({slot:1,meta:{err:null}},{meta:{err:null},slot:1})});
 assert.deepEqual(await rpc('getTransaction'),{slot:1,meta:{err:null}});
});
test('consensus rejects conflicting evidence',async()=>{
 const rpc=createConsensusRpc(endpoints,{fetcher:mock({slot:1},{slot:2})});
 await assert.rejects(rpc('getTransaction'),/disagrees/);
});
test('consensus rejects missing evidence and provider outage',async()=>{
 await assert.rejects(createConsensusRpc(endpoints,{fetcher:mock(null,{slot:1})})('getTransaction'),/disagrees/);
 await assert.rejects(createConsensusRpc(endpoints,{fetcher:mock({slot:1},Error('offline'))})('getTransaction'),/offline/);
});
test('consensus rejects a single host and repeated hosts',()=>{
 assert.throws(()=>createConsensusRpc([endpoints[0]]),/Independent/);
 assert.throws(()=>createConsensusRpc([endpoints[0],endpoints[0]+'/other']),/Independent/);
});
