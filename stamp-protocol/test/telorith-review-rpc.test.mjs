import test from 'node:test';
import assert from 'node:assert/strict';
import { createReviewRpc, validateReviewRequest } from '../src/telorith-review-rpc.mjs';

test('review RPC excludes submission and rejects signed simulation packets', () => {
  const addresses = Array(5).fill('11111111111111111111111111111111');
  const request = { accounts: { addresses } };
  const packet = Buffer.alloc(145);
  packet[0]=2;
  assert.ok(validateReviewRequest('simulateTransaction', [packet.toString('base64'),request]));
  packet[1]=1;
  assert.equal(validateReviewRequest('simulateTransaction', [packet.toString('base64'),request]),null);
  assert.equal(validateReviewRequest('sendTransaction', [packet.toString('base64')]),null);

  const versionOne = Buffer.alloc(145);
  versionOne[0] = 0x81;
  versionOne[1] = 2;
  assert.ok(validateReviewRequest('simulateTransaction', [versionOne.toString('base64'),request]));
  versionOne[versionOne.length - 128] = 1;
  assert.equal(validateReviewRequest('simulateTransaction', [versionOne.toString('base64'),request]),null);
});

test('review RPC fails over to a verified Mainnet provider', async () => {
  const called = [];
  const primary = async () => { throw Error('down'); };
  const fallback = async (method,params) => {
    called.push([method,params]);
    return method==='getGenesisHash'?'5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d':480000000;
  };
  const invoke=createReviewRpc([primary,fallback]);
  assert.equal(await invoke('getBlockHeight',[]),480000000);
  assert.equal(await invoke('getBlockHeight',[]),480000000);
  assert.equal(called.filter(([method])=>method==='getGenesisHash').length,1);
});
