import assert from 'node:assert/strict';
import test from 'node:test';
import { createMintReader } from '../src/mint-link.mjs';

const address = '3'.repeat(44);
const genesis = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';

function fixture(update = {}, chain = genesis) {
  return async (method, params) => {
    if (method === 'getGenesisHash') return chain;
    assert.deepEqual(params, [address, { encoding: 'jsonParsed', commitment: 'finalized' }]);
    return {
      context: { slot: 42 },
      value: { owner: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', data: {
        parsed: { type: 'mint', info: {
          isInitialized: true, decimals: 6, supply: '1000000000000', mintAuthority: null, freezeAuthority: null,
          ...update,
        } },
      } },
    };
  };
}

test('configuration must select a specific mint and network', async () => {
  assert.deepEqual(await createMintReader()(), { state: 'not-configured' });
  assert.throws(() => createMintReader({ address }), /Invalid QSTAMP/);
});

test('verified finalized read identifies cap and does not conflate burns with excess issuance', async () => {
  const exact = await createMintReader({ address, network: 'devnet', rpc: fixture() })();
  assert.equal(exact.state, 'verified');
  assert.equal(exact.atConfiguredCap, true);
  const lower = await createMintReader({ address, network: 'devnet', rpc: fixture({ supply: '9' }) })();
  assert.equal(lower.state, 'verified');
  assert.equal(lower.atConfiguredCap, false);
});

test('fails closed on network, mint authorities, decimal and supply mismatches', async () => {
  for (const rpc of [fixture({}, 'wrong-genesis'), fixture({ mintAuthority: address }),
    fixture({ supply: '1000000000001' }), fixture({ decimals: 9 })]) {
    assert.equal((await createMintReader({ address, network: 'devnet', rpc })()).state, 'mismatch');
  }
});

test('deduplicates polling and never substitutes stale supply after RPC fails', async () => {
  let now = 1000;
  let fail = false;
  let calls = 0;
  const rpc = async (...args) => {
    calls++;
    if (fail) throw Error('unavailable');
    return fixture()(...args);
  };
  const read = createMintReader({ address, network: 'devnet', rpc, clock: () => now });
  await Promise.all([read(), read(), read()]);
  assert.equal(calls, 2);
  now += 15_001;
  fail = true;
  const result = await read();
  assert.equal(result.state, 'unavailable');
  assert.equal(result.supplyRaw, undefined);
});
