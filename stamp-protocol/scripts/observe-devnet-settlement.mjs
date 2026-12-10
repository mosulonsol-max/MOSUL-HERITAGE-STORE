import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';

const fixture = JSON.parse(await readFile(new URL('../evidence/atomic-fee-devnet.json', import.meta.url)));
const endpoint = 'https://api.devnet.solana.com';

async function lookup(signature, expectFailure) {
  const start = performance.now();
  const response = await fetch(endpoint, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12_000),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getTransaction', params: [
      signature, { commitment: 'finalized', encoding: 'json', maxSupportedTransactionVersion: 0 },
    ] }),
  });
  assert.equal(response.ok, true, 'Devnet RPC request failed');
  const { result } = await response.json();
  assert.ok(result?.meta, 'Missing finalized receipt');
  assert.equal(result.meta.err !== null, expectFailure);
  const pre = new Map(result.meta.preTokenBalances.filter(row => row.mint === fixture.mint)
    .map(row => [row.accountIndex, BigInt(row.uiTokenAmount.amount)]));
  const deltas = result.meta.postTokenBalances.filter(row => row.mint === fixture.mint)
    .map(row => String(BigInt(row.uiTokenAmount.amount) - (pre.get(row.accountIndex) ?? 0n)));
  if (expectFailure) {
    assert.equal(deltas.length, fixture.deltas.length);
    assert.ok(deltas.every(delta => delta === '0'));
  } else {
    assert.deepEqual(deltas.filter(delta => delta !== '0').sort(), [...fixture.deltas].sort());
  }
  return { signature, slot: result.slot, blockTime: result.blockTime, feeLamports: result.meta.fee,
    failed: expectFailure, deltas, rpcRoundTripMs: Math.round(performance.now() - start) };
}

const successful = await lookup(fixture.finalizedSuccess, false);
const failed = await lookup(fixture.finalizedFailed, true);
console.log(JSON.stringify({ source: endpoint, observedAt: new Date().toISOString(),
  scope: 'read-only finalized Devnet receipts; round-trip is retrieval latency',
  successful, failed }, null, 2));
