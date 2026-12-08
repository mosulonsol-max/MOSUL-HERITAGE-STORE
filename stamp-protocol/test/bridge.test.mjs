import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openBridgeJournal } from '../src/bridge.mjs';
import {
  createTestnetEvidenceVerifier,
  SOLANA_DEVNET_GENESIS,
  ZCASH_TESTNET_GENESIS,
} from '../src/chain-verification.mjs';

const solanaRequest = { actor: 'operator', chain: 'solana-devnet', transactionId: '3'.repeat(87) };
const zcashRequest = {
  actor: 'operator', chain: 'zcash-testnet', transactionId: 'b'.repeat(64), blockId: 'a'.repeat(64),
};

function solanaVerifier(network) {
  const createRpc = () => async (method) => {
    if (network.offline) throw new Error('Private transport diagnostic');
    const signature = solanaRequest.transactionId;
    switch (method) {
      case 'getGenesisHash': return SOLANA_DEVNET_GENESIS;
      case 'getSignatureStatuses':
        return { value: [{ confirmationStatus: 'finalized', err: null, slot: network.position }] };
      case 'getTransaction':
        return { slot: network.position, transaction: { signatures: [signature] }, meta: { err: null } };
      case 'getBlock': return { blockhash: network.blockId, signatures: [signature] };
      default: throw new Error('Unexpected method');
    }
  };
  return createTestnetEvidenceVerifier({
    chain: solanaRequest.chain,
    providers: ['one', 'two'].map(id => ({ id, rpc: createRpc() })),
  });
}

function zcashVerifier(network) {
  const createRpc = () => async (method, params) => {
    const { transactionId, blockId } = zcashRequest;
    switch (method) {
      case 'getblockhash': return params[0] === 0 ? ZCASH_TESTNET_GENESIS : network.canonical;
      case 'getblock': return { hash: blockId, height: 1000, tx: [transactionId], confirmations: network.depth };
      case 'getrawtransaction': return { txid: transactionId, blockhash: blockId, in_active_chain: true };
      default: throw new Error('Unexpected method');
    }
  };
  return createTestnetEvidenceVerifier({
    chain: zcashRequest.chain,
    providers: ['one', 'two'].map(id => ({ id, rpc: createRpc() })),
  });
}

function journal(t, verifiers, path) {
  const opened = openBridgeJournal({ path, verifiers });
  t.after(opened.close);
  return opened;
}

test('reserves verified evidence once across accounts, connections and restarts', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'qstamp-bridge-'));
  try {
    const path = join(directory, 'bridge.sqlite');
    const network = { blockId: '4'.repeat(44), position: 123 };
    const verifiers = { [solanaRequest.chain]: solanaVerifier(network) };
    const first = openBridgeJournal({ path, verifiers });
    const second = openBridgeJournal({ path, verifiers });
    let winner;
    try {
      const results = await Promise.allSettled([
        first.consume(solanaRequest), second.consume({ ...solanaRequest, actor: 'other' }),
      ]);
      assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
      assert.equal(results.find(result => result.status === 'rejected').reason.code, 'REPLAY');
      winner = results[0].status === 'fulfilled' ? 'operator' : 'other';
    } finally {
      first.close();
      second.close();
    }
    const restored = openBridgeJournal({ path, verifiers });
    try {
      const loser = winner === 'operator' ? 'other' : 'operator';
      assert.equal(restored.list(winner)[0].evidence.position, 123);
      assert.deepEqual(restored.list(loser), []);
      await assert.rejects(restored.revalidate({ ...solanaRequest, actor: loser }), { code: 'NOT_FOUND' });
      await assert.rejects(restored.consume(solanaRequest), { code: 'REPLAY' });
    } finally {
      restored.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('unavailable providers downgrade confidence and a changed canonical block leaves a permanent tombstone', async t => {
  const network = { blockId: '4'.repeat(44), position: 123 };
  const bridge = journal(t, { [solanaRequest.chain]: solanaVerifier(network) });
  assert.equal((await bridge.consume(solanaRequest)).state, 'confirmed');
  network.offline = true;
  const unavailable = await bridge.revalidate(solanaRequest);
  assert.equal(unavailable.state, 'unconfirmed');
  assert.equal(unavailable.reason, 'RPC_UNAVAILABLE');
  assert.equal(unavailable.revision, 2);
  network.offline = false;
  assert.equal((await bridge.revalidate(solanaRequest)).state, 'confirmed');
  network.blockId = '5'.repeat(44);
  const changed = await bridge.revalidate(solanaRequest);
  assert.equal(changed.state, 'chain-changed');
  assert.equal(changed.evidence.blockId, '4'.repeat(44));
  assert.equal(changed.reason, 'CHAIN_CHANGED');
  network.blockId = changed.evidence.blockId;
  assert.deepEqual(await bridge.revalidate(solanaRequest), changed);
  await assert.rejects(bridge.consume(solanaRequest), { code: 'REPLAY' });
});

test('Zcash shallow evidence cannot reserve an ID and a canonical reorganization blocks reuse', async t => {
  const network = { canonical: zcashRequest.blockId, depth: 20 };
  const bridge = journal(t, { [zcashRequest.chain]: zcashVerifier(network) });
  await assert.rejects(bridge.consume(zcashRequest), { code: 'NOT_CONFIRMED' });
  assert.deepEqual(bridge.list(zcashRequest.actor), []);
  network.depth = 29;
  assert.equal((await bridge.consume(zcashRequest)).evidence.confirmations, 29);
  network.depth = 30;
  assert.equal((await bridge.revalidate(zcashRequest)).evidence.confirmations, 30);
  network.canonical = 'f'.repeat(64);
  assert.equal((await bridge.revalidate(zcashRequest)).state, 'chain-changed');
});

test('a stale concurrent response cannot overwrite a changed-chain observation', async t => {
  let resolveObservation;
  let attempt = 0;
  const network = { blockId: '4'.repeat(44), position: 123 };
  const real = solanaVerifier(network);
  const verifier = {
    verify: real.verify,
    revalidate: async previous => {
      attempt += 1;
      if (attempt === 1) return new Promise(resolve => { resolveObservation = () => resolve(previous); });
      return real.revalidate(previous);
    },
  };
  const bridge = journal(t, { [solanaRequest.chain]: verifier });
  await bridge.consume(solanaRequest);
  const stale = bridge.revalidate(solanaRequest);
  network.blockId = '5'.repeat(44);
  assert.equal((await bridge.revalidate(solanaRequest)).state, 'chain-changed');
  resolveObservation();
  await assert.rejects(stale, { code: 'CONFLICT' });
  assert.equal(bridge.list('operator')[0].revision, 2);
});

test('rejects unknown networks, missing verifiers and inconsistent verifier outputs', async t => {
  const bridge = journal(t, {});
  await assert.rejects(bridge.consume({ ...solanaRequest, chain: 'solana-mainnet' }), { code: 'INVALID_INPUT' });
  await assert.rejects(bridge.consume(solanaRequest), { code: 'NOT_CONFIGURED' });
  const forged = journal(t, {
    [solanaRequest.chain]: { verify: async () => ({ ...solanaRequest }), revalidate: async () => null },
  });
  await assert.rejects(forged.consume(solanaRequest), { code: 'INVALID_EVIDENCE' });
  assert.deepEqual(forged.list(solanaRequest.actor), []);
});

test('a definitive reorganization survives a concurrent confirmation that commits first', async t => {
  let finishReorganization;
  let attempt = 0;
  const network = { blockId: '4'.repeat(44), position: 123 };
  const real = solanaVerifier(network);
  const verifier = {
    verify: real.verify,
    revalidate: async previous => {
      attempt += 1;
      if (attempt === 1) {
        await new Promise(resolve => { finishReorganization = resolve; });
      }
      return real.revalidate(previous);
    },
  };
  const bridge = journal(t, { [solanaRequest.chain]: verifier });
  await bridge.consume(solanaRequest);
  const pending = bridge.revalidate(solanaRequest);
  assert.equal((await bridge.revalidate(solanaRequest)).state, 'confirmed');
  network.blockId = '5'.repeat(44);
  finishReorganization();
  assert.equal((await pending).state, 'chain-changed');
  assert.equal(bridge.list('operator')[0].revision, 3);
});
