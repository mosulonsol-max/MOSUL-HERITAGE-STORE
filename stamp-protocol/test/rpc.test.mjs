import test from 'node:test';
import assert from 'node:assert/strict';
import {createRpc} from '../src/rpc.mjs';
const mock=(patch={})=>async(url,opts)=>({ok:true,json:async()=>({jsonrpc:'2.0',id:JSON.parse(opts.body).id,result:null,...patch})});
test('valid null result and distinct request IDs',async()=>{const ids=[];const rpc=createRpc('https://example.org',{fetcher:async(u,o)=>{assert.equal(o.redirect,'error');ids.push(JSON.parse(o.body).id);return mock()(u,o)}});assert.deepEqual(await Promise.all([rpc('a'),rpc('b')]),[null,null]);assert.deepEqual(ids,[1,2]);});
test('reject invalid envelopes',async()=>{for(const patch of [{id:9},{jsonrpc:'1.0'},{error:null},{error:{code:-1}}]) await assert.rejects(createRpc('https://example.org',{fetcher:mock(patch)})('a'),/rejected/);});
test('reject null and absent result',async()=>{for(const data of [null,{jsonrpc:'2.0',id:1}]) await assert.rejects(createRpc('https://example.org',{fetcher:async()=>({ok:true,json:async()=>data})})('a'),/rejected/);});
test('reject insecure endpoints and invalid config',()=>{for(const url of ['http://example.org','https://user:pass@example.org','https://example.org/#x']) assert.throws(()=>createRpc(url));assert.throws(()=>createRpc('https://example.org',{timeoutMs:0}));});
test('reject HTTP failures and invalid request',async()=>{const rpc=createRpc('https://example.org',{fetcher:async()=>({ok:false,status:503})});await assert.rejects(rpc('a'),/503/);await assert.rejects(rpc(''),/invalid RPC request/);});
