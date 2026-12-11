import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPreviousAttempt, completeWalletSignature } from '../public/telorith/issuance-review.mjs';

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

test('issuance preserves the reviewed message and requires a valid treasury signature before mint signing', async () => {
  const base58 = bytes => {
    const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
    let number = BigInt('0x' + Buffer.from(bytes).toString('hex'));
    let encoded = '';
    while (number) {
      encoded = alphabet[Number(number % 58n)] + encoded;
      number /= 58n;
    }
    const firstNonzero = bytes.findIndex(byte => byte !== 0);
    return '1'.repeat(firstNonzero === -1 ? bytes.length : firstNonzero) + encoded;
  };
  globalThis.isSecureContext = true;
  const wallet = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']);
  const mint = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']);
  const walletKey = new Uint8Array(await crypto.subtle.exportKey('raw', wallet.publicKey));
  const mintKey = new Uint8Array(await crypto.subtle.exportKey('raw', mint.publicKey));
  const treasury = base58(walletKey);
  const mintAddress = base58(mintKey);
  const messageBytes = Uint8Array.of(0x80, 2, 0, 0, 2, ...walletKey, ...mintKey, ...new Uint8Array(32), 0, 0);
  const walletSignature = new Uint8Array(await crypto.subtle.sign('Ed25519', wallet.privateKey, messageBytes));
  const mintSignature = new Uint8Array(await crypto.subtle.sign('Ed25519', mint.privateKey, messageBytes));
  const signed = Uint8Array.of(2, ...walletSignature, ...new Uint8Array(64), ...messageBytes);
  let mintSigningCalls = 0;
  const pending = {
    transaction: { messageBytes },
    mintSigner: {
      address: mintAddress,
      async signTransactions([transaction]) {
        mintSigningCalls++;
        assert.deepEqual(transaction.signatures[treasury], walletSignature);
        assert.deepEqual(transaction.messageBytes, messageBytes);
        return [{ [mintAddress]: mintSignature }];
      },
    },
  };
  const modified = signed.slice();
  modified[129 + 70] = 1;
  await assert.rejects(completeWalletSignature(pending, modified, treasury), /different message/);
  const forged = signed.slice();
  forged[1] ^= 1;
  await assert.rejects(completeWalletSignature(pending, forged, treasury), /invalid treasury signature/);
  assert.equal(mintSigningCalls, 0);

  const complete = await completeWalletSignature(pending, signed, treasury);
  assert.equal(complete.txid, base58(walletSignature));
  assert.deepEqual(complete.wire, Uint8Array.of(2, ...walletSignature, ...mintSignature, ...messageBytes));
  assert.equal(mintSigningCalls, 1);
});
