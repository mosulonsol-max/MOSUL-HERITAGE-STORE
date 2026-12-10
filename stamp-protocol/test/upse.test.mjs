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

test('direct SOL, BTC and ETH invoices settle to the approved merchant wallet, without a second transfer', async t => {
  const f = fixture();
  const dir = await mkdtemp(join(tmpdir(), 'qstamp-direct-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let sweepAttempts = 0;
  const direct = { id: 'direct', environment: 'simulation',
    quote: invoice => ({ inputAsset: invoice.inputAsset, outputAsset: invoice.outputAsset,
      depositDestination: invoice.destination, input: invoice.net, minOutput: invoice.net, expires: 200,
      fees: [], legs: [{ from: invoice.inputAsset, to: invoice.outputAsset }] }),
    settle: () => { sweepAttempts++; throw Error('A direct payment must never sweep funds'); },
  };
  const options = { ...f.options, path: join(dir, 'orders.sqlite'), providers: [
    { ...direct, id: 'wrong-address', quote: invoice => ({
      ...direct.quote(invoice), depositDestination: 'intermediary-wallet',
    }) },
    { ...direct, id: 'fee', quote: invoice => ({
      ...direct.quote(invoice), fees: [{ kind: 'provider', asset: invoice.inputAsset, amount: '1' }],
    }) },
    direct,
  ] };
  const invoices = [];
  let engine = openUpse(options);
  try {
    assert.throws(() => engine.create('heritage', 'invalid', { ...terms, mode: 'direct' }), /Invalid direct invoice/);
    for (const asset of [A, B, D]) {
      const id = engine.create('heritage', asset, {
        ...terms, inputAsset: asset, outputAsset: asset, destination: asset + ':wallet', mode: 'direct',
      }).id;
      await assert.rejects(engine.settle('heritage', id), /not paid/);
      const { route } = await engine.quote('heritage', id);
      assert.equal(route.id, 'direct');
      const network = options.assets.find(item => item.id === asset).network;
      const proof = asset + ':proof';
      const evidence = { id: proof, asset, network, amount: '700', finalized: true,
        destination: route.depositDestination, reference: id };
      f.ledger.set(proof, { ...evidence, destination: 'other-wallet' });
      await assert.rejects(engine.confirmDeposit('heritage', id, proof), /mismatch/);
      f.ledger.set(proof, { ...evidence, finalized: false });
      await assert.rejects(engine.confirmDeposit('heritage', id, proof), /mismatch/);
      f.ledger.set(proof, evidence);
      const settled = await engine.confirmDeposit('heritage', id, proof);
      assert.equal(settled.state, 'settled');
      assert.deepEqual(settled.settlement, settled.deposit);
      const duplicate = await engine.quote('heritage', engine.create('heritage', asset + ':second', {
        ...terms, inputAsset: asset, outputAsset: asset, destination: asset + ':wallet', mode: 'direct',
      }).id);
      f.ledger.set(proof, { ...evidence, reference: duplicate.id });
      await assert.rejects(engine.confirmDeposit('heritage', duplicate.id, proof), /UNIQUE/);
      assert.equal(engine.inspect('heritage', duplicate.id).state, 'quoted');
      invoices.push(settled);
    }
  } finally { engine.close(); }
  engine = openUpse(options);
  try {
    for (const invoice of invoices) assert.deepEqual(await engine.settle('heritage', invoice.id), invoice);
    assert.equal(sweepAttempts, 0);
  } finally { engine.close(); }
});
