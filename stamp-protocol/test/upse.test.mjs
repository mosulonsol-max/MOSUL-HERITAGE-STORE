import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openUpse } from '../src/upse.mjs';

const A = 'btc:sim', B = 'sol:sim', C = 'usd:sim', D = 'eth:sim';
const terms = { inputAsset: A, outputAsset: B, destination: 'merchant-wallet', net: '700', maxInput: '900' };

function fixture() {
  const ledger = new Map();
  const paid = new Map();
  let time = 100;
  let loseReply = false;
  const defs = [[A, 'utxo', 8], [B, 'account', 9], [C, 'bank', 2], [D, 'evm', 18]];
  const assets = defs.map(([id, network, decimals]) => ({ id, network, decimals }));
  const adapters = defs.map(([, id]) => ({ id, environment: 'simulation', verify: ({ proof }) => ledger.get(proof) }));
  const rails = (id, input) => ({
    id, environment: 'simulation',
    quote: terms => ({
      inputAsset: terms.inputAsset, outputAsset: terms.outputAsset,
      depositDestination: 'intake', input, minOutput: terms.net, expires: 200,
      fees: [{ kind: 'provider', amount: '10', asset: terms.inputAsset }],
      legs: [{ from: terms.inputAsset, to: C }, { from: C, to: terms.outputAsset }],
    }),
    settle({ route, idempotencyKey }) {
      const proof = 'payout-' + idempotencyKey;
      if (!paid.has(idempotencyKey)) {
        const network = assets.find(asset => asset.id === route.outputMint).network;
        const record = { id: proof, finalized: true, network, asset: route.outputMint,
          destination: route.destination, amount: route.net, reference: idempotencyKey };
        paid.set(idempotencyKey, record);
        ledger.set(proof, record);
      }
      if (loseReply) throw Error('Simulator lost payout acknowledgement');
      return proof;
    },
  });
  return { ledger, paid, advance: value => { time = value; }, loseReply: value => { loseReply = value; }, options: {
    assets, adapters, clock: () => time,
    providers: [rails('expensive', '830'), rails('cheap', '790'),
      { ...rails('offline', '750'), quote: async () => { throw Error('Offline'); } }],
    suggest: () => 'expensive',
  } };
}

test('HERITAGE fixture discovers a two-leg route, recovers an ambiguous payout and gates delivery on verified settlement', async t => {
  const f = fixture();
  const dir = await mkdtemp(join(tmpdir(), 'qstamp-upse-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const options = { ...f.options, path: join(dir, 'orders.sqlite') };
  let engine = openUpse(options);
  let id;
  try {
    ({ id } = engine.create('heritage', 'artifact-order', terms));
    assert.equal(engine.create('heritage', 'artifact-order', terms).id, id);
    await assert.rejects(engine.settle('heritage', id), /not paid/);
    const quoted = await engine.quote('heritage', id);
    assert.equal(quoted.route.id, 'cheap');
    assert.deepEqual(quoted.route.legs, [{ from: A, to: C }, { from: C, to: B }]);
    const evidence = { id: 'input', network: 'utxo', asset: A, finalized: true,
      amount: quoted.route.input, destination: 'intake', reference: id };
    f.ledger.set('input', { ...evidence, amount: '789' });
    await assert.rejects(engine.confirmDeposit('heritage', id, 'input'), /mismatch/);
    f.ledger.set('input', { ...evidence, network: 'evm' });
    await assert.rejects(engine.confirmDeposit('heritage', id, 'input'), /mismatch/);
    f.ledger.set('input', evidence);
    assert.equal((await engine.confirmDeposit('heritage', id, 'input')).state, 'paid');
    await assert.rejects(engine.confirmDeposit('heritage', id, 'input'), /unavailable/);
    f.loseReply(true);
    await assert.rejects(engine.settle('heritage', id), /lost payout/);
    assert.equal(engine.inspect('heritage', id).state, 'paid');
  } finally { engine.close(); }
  f.loseReply(false);
  engine = openUpse(options);
  try {
    const payout = await engine.settle('heritage', id);
    assert.equal(payout.state, 'settled');
    assert.equal(payout.settlement.asset, B);
    assert.equal(payout.settlement.amount, '700');
    const delivered = new Set();
    function deliver(order) {
      assert.equal(order.state, 'settled');
      assert.equal(order.settlement.destination, terms.destination);
      delivered.add(order.id);
    }
    deliver(payout);
    deliver(await engine.settle('heritage', id));
    assert.equal(delivered.size, 1);
    assert.equal(f.paid.size, 1);
    assert.deepEqual(await engine.settle('heritage', id), payout);
    assert.throws(() => engine.inspect('another-store', id), /unavailable/);
    const other = engine.create('another-store', 'artifact-order', { ...terms, outputAsset: D });
    assert.deepEqual((await engine.quote('another-store', other.id)).route.legs.at(-1), { from: C, to: D });
  } finally { engine.close(); }
});

test('UPSE blocks expired quotes and proof reuse across invoices', async () => {
  const f = fixture();
  const engine = openUpse(f.options);
  try {
    const first = await engine.quote('shop', engine.create('shop', 'one', terms).id);
    const second = await engine.quote('shop', engine.create('shop', 'two', terms).id);
    f.ledger.set('proof', { id: 'canonical-proof', network: 'utxo', asset: A, finalized: true,
      amount: '790', destination: 'intake', reference: first.id });
    await engine.confirmDeposit('shop', first.id, 'proof');
    f.ledger.set('alias', { ...f.ledger.get('proof'), reference: second.id });
    await assert.rejects(engine.confirmDeposit('shop', second.id, 'alias'), /UNIQUE/);
    f.advance(200);
    await assert.rejects(engine.confirmDeposit('shop', second.id, 'alias'), /expired/);
    assert.equal(engine.inspect('shop', second.id).state, 'quoted');
  } finally { engine.close(); }
});

test('AQIC: 64 combined provider, advisor, verification, acknowledgement and concurrency scenarios', async () => {
  for (let mask=0; mask<64; mask++) {
    const f=fixture();
    const [expensive,cheap]=f.options.providers;
    if(mask&1) cheap.quote=()=>{throw Error('offline')};
    if(mask&2) f.options.suggest=()=>{throw Error('AI unavailable')};
    const selected=mask&1?expensive:cheap;
    const original=selected.settle;
    let calls=0;
    selected.settle=async args=>{ calls++; return original(args); };
    const engine=openUpse(f.options);
    try {
      const {id}=engine.create('shop','order',terms);
      const {route}=await engine.quote('shop',id);
      assert.equal(route.id,selected.id);
      const deposit={id:'input',network:'utxo',asset:A,finalized:true,
        amount:route.input,destination:'intake',reference:id};
      f.ledger.set('payment',{...deposit,finalized:!(mask&4),amount:mask&8?'1':route.input});
      if(mask&12) {
        await assert.rejects(engine.confirmDeposit('shop',id,'payment'),/mismatch/);
        await assert.rejects(engine.settle('shop',id),/not paid/);
        assert.equal(calls,0);
        f.ledger.set('payment',deposit);
      }
      await engine.confirmDeposit('shop',id,'payment');
      const batch=()=>Promise.allSettled(Array.from({length:mask&32?16:1},()=>engine.settle('shop',id)));
      if(mask&16) {
        f.loseReply(true);
        const lost=await batch();
        assert.ok(lost.every(r=>r.status==='rejected' && /lost payout/.test(r.reason.message)));
        assert.equal(engine.inspect('shop',id).state,'paid');
        assert.equal(calls,1);
        f.loseReply(false);
      }
      const results=await batch();
      assert.ok(results.every(r=>r.status==='fulfilled' && r.value.state==='settled' &&
        r.value.settlement.amount===terms.net && r.value.settlement.destination===terms.destination));
      assert.equal(calls,mask&16?2:1,'provider calls for mask '+mask);
      assert.equal(f.paid.size,1);
    } finally {engine.close();}
  }
});

test('AQIC: clock failure or rollback cannot revive a quote',async()=>{
  for(const time of [NaN,undefined,-1,99,100.5]) {
    const f=fixture();
    const engine=openUpse(f.options);
    try {
      const {id}=engine.create('shop','time',terms);
      const {route}=await engine.quote('shop',id);
      f.ledger.set('proof',{id:'proof',network:'utxo',asset:A,finalized:true,
        amount:route.input,destination:'intake',reference:id});
      f.advance(time);
      await assert.rejects(engine.confirmDeposit('shop',id,'proof'),/clock/);
      assert.equal(engine.inspect('shop',id).state,'quoted');
    } finally {engine.close();}
  }
});

import {fork} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {once} from 'node:events';

test('separate UPSE processes share a durable dispatch guard, including worker death',async t=>{
  const root=await mkdtemp(join(tmpdir(),'upse-worker-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  for(const mode of ['normal','crash']){
    const path=join(root,mode);
    const f=fixture();
    const engine=openUpse({...f.options,path});
    try {
      const {id}=engine.create('shop','order',terms);
      const {route}=await engine.quote('shop',id);
      f.ledger.set('p',{id:'in',network:'utxo',asset:A,finalized:true,
        amount:route.input,destination:'intake',reference:id});
      await engine.confirmDeposit('shop',id,'p');
      function launch(action){
        const child=fork(new URL('./fixtures/settlement-worker.mjs',import.meta.url),
          [path,id,action],{env:{TZ:'UTC'},timeout:5000});
        const messages=[];
        child.on('message',m=>messages.push(m));
        return {child,messages,done:once(child,'exit')};
      }
      const one=launch(mode);
      assert.equal((await once(one.child,'message'))[0],'dispatch');
      if(mode==='crash') assert.equal((await one.done)[0],17);
      const two=launch('normal');
      await two.done;
      if(mode!=="crash") one.child.send("resume");
      await one.done;
      assert.equal((await two.done)[0],0);
      assert.equal(await readFile(path+'.calls','utf8'),'dispatch\n');
      assert.deepEqual(two.messages,['Settlement in progress or awaiting reconciliation']);
      assert.equal(engine.inspect('shop',id).state,mode==='crash'?'paid':'settled');
      if(mode==='crash'){
        await assert.rejects(engine.reconcile('shop',id,'unknown'),/mismatch/);
        f.ledger.set('out',{id:'proof-out',network:'account',asset:B,finalized:true,
          amount:terms.net,destination:terms.destination,reference:id});
        assert.equal((await engine.reconcile('shop',id,'out')).state,'settled');
        assert.equal((await engine.settle('shop',id)).settlement.id,'proof-out');
        assert.equal(f.paid.size,0);
      }
    }finally{engine.close();}
  }
});

test('lost acknowledgement uses lookup, rejects wrong attempt and verifies before finalizing',async()=>{
  const f=fixture();
  const provider=f.options.providers[1];
  let calls=0,correct=false;
  const send=provider.settle;
  provider.settle=args=>{calls++;return send(args)};
  provider.lookup=({attempt,idempotencyKey})=>({status:'paid',attempt:correct?attempt:'other',proof:'payout-'+idempotencyKey});
  const engine=openUpse(f.options);
  try{
    const {id}=engine.create('shop','recover',terms);
    const {route}=await engine.quote('shop',id);
    f.ledger.set('in',{id:'in',network:'utxo',asset:A,finalized:true,reference:id,
      amount:route.input,destination:'intake'});
    await engine.confirmDeposit('shop',id,'in');
    f.loseReply(true);
    await assert.rejects(engine.settle('shop',id),/lost payout/);
    await assert.rejects(engine.settle('shop',id),/Awaiting/);
    correct=true;
    assert.equal((await engine.settle('shop',id)).state,'settled');
    assert.equal(calls,1);
  }finally{engine.close();}
});
