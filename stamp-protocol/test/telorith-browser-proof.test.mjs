import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';
import { readChallenge, signProof } from '../public/telorith/wallet-proof.mjs';
import { issueWalletChallenge, verifyWalletChallenge } from '../src/telorith-launch-evidence.mjs';

function base58(bytes) {
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  let value = BigInt('0x' + bytes.toString('hex'));
  let result = '';
  while (value > 0n) {
    result = alphabet[Number(value % 58n)] + result;
    value /= 58n;
  }
  const zeros = bytes.findIndex(value => value !== 0);
  return '1'.repeat(zeros < 0 ? bytes.length : zeros) + result;
}

test('wallet proof round-trips through the existing server verifier', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const address = base58(publicKey.export({ format: 'der', type: 'spki' }).subarray(-32));
  const now = Date.now();
  const challenge = issueWalletChallenge(address, 'treasury', now);
  const { role, nonce, issuedAt } = challenge;
  const fragment = '#' + new URLSearchParams({ address, role, nonce, issuedAt });
  const parsed = readChallenge(fragment, now);
  assert.deepEqual(parsed, challenge);
  const wallet = { connect: async () => ({ publicKey: address }),
    signMessage: async bytes => ({ signature: sign(null, bytes, privateKey) }) };
  const proof = await signProof(wallet, parsed, now);
  assert.ok(verifyWalletChallenge(proof.challenge, Buffer.from(proof.signature, 'base64'), now));
  await assert.rejects(signProof({ ...wallet, connect: async () => ({ publicKey: 'other' }) }, parsed, now), /Switch/);
  assert.throws(() => readChallenge(fragment, challenge.expiresAt), /expired/);
});
