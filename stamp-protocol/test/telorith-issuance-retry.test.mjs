import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPreviousAttempt } from '../public/telorith/issuance-review.mjs';

const proof = { mint:'11111111111111111111111111111111', lastValidBlockHeight:40 };
test('recovery requires expiration at finalized commitment and a fresh absence result', async () => {
  const rpc = (height, slot, value) => async (method,params) => {
    if (method === 'getEpochInfo') return {blockHeight:height,absoluteSlot:90};
    assert.equal(params[1].minContextSlot,90);
    return {context:{slot},value};
  };
  assert.equal(await checkPreviousAttempt(proof,rpc(40,90,null)),'still-live');
  await assert.rejects(checkPreviousAttempt(proof,rpc(41,89,null)), /Stale/);
  assert.equal(await checkPreviousAttempt(proof,rpc(41,90,{})),'mint-exists');
  assert.equal(await checkPreviousAttempt(proof,rpc(41,90,null)),'safe-to-prepare');
  assert.equal(await checkPreviousAttempt({...proof,signature:'seen'},()=>assert.fail()),'signature-recorded');
});
