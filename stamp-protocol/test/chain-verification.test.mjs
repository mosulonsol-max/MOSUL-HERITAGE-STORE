import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createTestnetEvidenceVerifier,
  createZcashEvidenceRpc,
  SOLANA_DEVNET_GENESIS,
  ZCASH_TESTNET_GENESIS,
} from '../src/chain-verification.mjs';

const signature = '3'.repeat(87);
const solanaBlock = '4'.repeat(44);
const zcashBlock = 'a'.repeat(64);
const zcashTx = 'b'.repeat(64);
const ids = ['first-node', 'second-node'];

function solanaRpc({
  genesis = SOLANA_DEVNET_GENESIS,
  status = { confirmationStatus: 'finalized', err: null, slot: 123 },
  getBlock = () => ({ blockhash: solanaBlock, signatures: [signature] }),
  transactionError = null,
} = {}) {
  return async (method, params) => {
    if (method === 'getGenesisHash') return genesis;
    if (method === 'getSignatureStatuses') {
      assert.deepEqual(params, [[signature], { searchTransactionHistory: true }]);
      return { value: [status] };
    }
    if (method === 'getTransaction') {
      assert.equal(params[1].commitment, 'finalized');
      assert.equal(params[1].maxSupportedTransactionVersion, 1);
      return { slot: 123, transaction: { signatures: [signature] }, meta: { err: transactionError } };
    }
    if (method === 'getBlock') {
      assert.equal(params[0], 123);
      assert.equal(params[1].commitment, 'finalized');
      return getBlock();
    }
    throw new Error('Unexpected RPC call');
  };
}

function zcashRpc({ confirmations = 30, getCanonical = () => zcashBlock, active = true } = {}) {
  return async (method, params) => {
    if (method === 'getblockhash') return params[0] === 0 ? ZCASH_TESTNET_GENESIS : getCanonical();
    if (method === 'getblock') {
      assert.deepEqual(params, [zcashBlock, 1]);
      return { hash: zcashBlock, height: 1000, tx: [zcashTx], confirmations };
    }
    if (method === 'getrawtransaction') {
      assert.deepEqual(params, [zcashTx, 1, zcashBlock]);
      return { txid: zcashTx, blockhash: zcashBlock, in_active_chain: active };
    }
    throw new Error('Unexpected RPC call');
  };
}

function verifier(chain, first, second, options = {}) {
  return createTestnetEvidenceVerifier({
    chain, providers: [first, second].map((rpc, index) => ({ rpc, id: ids[index] })), ...options,
  });
}

test('Solana requires agreeing finalized block inclusion', async () => {
  const service = verifier('solana-devnet', solanaRpc(), solanaRpc());
  const evidence = await service.verify({ transactionId: signature });
  assert.equal(evidence.blockId, solanaBlock);
  assert.equal(evidence.confidence, 'finalized');
  assert.equal(evidence.replayKey, 'solana-devnet:' + signature);
  assert.deepEqual(evidence.operators, ids);
  assert.equal((await service.revalidate(evidence)).position, 123);
});

test('Solana rejects cross-network evidence, missing inclusion and failed or pending transactions', async () => {
  for (const [rpc, code] of [
    [solanaRpc({ genesis: 'foreign-network' }), 'CHAIN_MISMATCH'],
    [solanaRpc({ getBlock: () => ({ blockhash: solanaBlock, signatures: [] }) }), 'INCLUSION_UNVERIFIED'],
    [solanaRpc({ transactionError: 'InstructionError' }), 'INCLUSION_UNVERIFIED'],
    [solanaRpc({ status: { confirmationStatus: 'confirmed', err: null, slot: 123 } }), 'NOT_CONFIRMED'],
  ]) {
    await assert.rejects(verifier('solana-devnet', solanaRpc(), rpc).verify({ transactionId: signature }), { code });
  }
});

test('Solana disagreement and RPC failure do not degrade to a single node', async () => {
  const differentBlock = solanaRpc({ getBlock: () => ({ blockhash: '5'.repeat(44), signatures: [signature] }) });
  await assert.rejects(
    verifier('solana-devnet', solanaRpc(), differentBlock).verify({ transactionId: signature }),
    { code: 'PROVIDER_DISAGREEMENT' },
  );
  await assert.rejects(
    verifier('solana-devnet', solanaRpc(), async () => { throw Error('private endpoint details'); })
      .verify({ transactionId: signature }),
    { code: 'RPC_UNAVAILABLE', message: 'A required RPC operator is unavailable' },
  );
});

test('Solana revalidation notices when a previously verified block changes', async () => {
  let blockhash = solanaBlock;
  const getBlock = () => ({ blockhash, signatures: [signature] });
  const service = verifier('solana-devnet', solanaRpc({ getBlock }), solanaRpc({ getBlock }));
  const evidence = await service.verify({ transactionId: signature });
  blockhash = '5'.repeat(44);
  await assert.rejects(service.revalidate(evidence), { code: 'CHAIN_CHANGED' });
  assert.equal((await service.verify({ transactionId: signature })).replayKey, evidence.replayKey);
});

test('Zcash verifies canonical inclusion and reports the lowest observed depth', async () => {
  const service = verifier('zcash-testnet', zcashRpc({ confirmations: 32 }), zcashRpc());
  const evidence = await service.verify({ transactionId: zcashTx, blockId: zcashBlock });
  assert.equal(evidence.confidence, 'confirmation-depth');
  assert.equal(evidence.confirmations, 30);
  assert.equal(evidence.replayKey, 'zcash-testnet:' + zcashTx);
});

test('Zcash rejects shallow, inactive, or reorganized blocks', async () => {
  for (const [rpc, code] of [
    [zcashRpc({ confirmations: 23 }), 'NOT_CONFIRMED'],
    [zcashRpc({ active: false }), 'INCLUSION_UNVERIFIED'],
    [zcashRpc({ getCanonical: () => 'd'.repeat(64) }), 'CHAIN_CHANGED'],
  ]) {
    await assert.rejects(
      verifier('zcash-testnet', zcashRpc(), rpc).verify({ transactionId: zcashTx, blockId: zcashBlock }),
      { code },
    );
  }
});

test('configuration rejects single, duplicate, and production operators or networks', async () => {
  const rpc = solanaRpc();
  const providers = [{ id: 'one', rpc }, { id: 'two', rpc: solanaRpc() }];
  assert.throws(() => createTestnetEvidenceVerifier({ chain: 'solana-mainnet', providers }), TypeError);
  assert.throws(() => createTestnetEvidenceVerifier({ chain: 'solana-devnet', providers: providers.slice(0, 1) }), TypeError);
  assert.throws(() => verifier('solana-devnet', rpc, rpc), TypeError);
  assert.throws(() => createTestnetEvidenceVerifier({
    chain: 'solana-devnet', providers: [providers[0], { ...providers[1], id: 'one' }],
  }), TypeError);
  await assert.rejects(verifier('solana-devnet', rpc, solanaRpc()).verify({ transactionId: 'invalid' }), TypeError);
});

test('Zcash transport can authenticate a read-only legacy JSON-RPC call', async () => {
  const rpc = createZcashEvidenceRpc('http://127.0.0.1:18232', {
    authorization: 'Basic dGVzdDp0ZXN0',
    fetcher: async (url, config) => {
      assert.equal(url.port, '18232');
      assert.equal(config.redirect, 'error');
      assert.equal(config.headers.authorization, 'Basic dGVzdDp0ZXN0');
      const request = JSON.parse(config.body);
      assert.deepEqual(request, { jsonrpc: '1.0', id: 1, method: 'getblockhash', params: [0] });
      return Response.json({ result: ZCASH_TESTNET_GENESIS, error: null, id: request.id });
    },
  });
  await assert.rejects(rpc('sendrawtransaction', ['test']), TypeError);
  assert.equal(await rpc('getblockhash', [0]), ZCASH_TESTNET_GENESIS);
});

test('Zcash transport rejects insecure endpoints and malformed or failed replies', async () => {
  assert.throws(() => createZcashEvidenceRpc('http://example.com:18232'), TypeError);
  assert.throws(() => createZcashEvidenceRpc('https://user:pass@example.com/'), TypeError);
  for (const envelope of [
    { id: 2, result: ZCASH_TESTNET_GENESIS, error: null },
    { id: 1, result: null, error: { code: -8 } },
    { id: 1, error: null },
  ]) {
    const rpc = createZcashEvidenceRpc('https://example.com/', { fetcher: async () => Response.json(envelope) });
    await assert.rejects(rpc('getblockhash', [0]), { message: 'Zcash RPC envelope rejected' });
  }
});
