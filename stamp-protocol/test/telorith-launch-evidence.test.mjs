import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';
import { decodeWallet, issueWalletChallenge, issuance, verifyIssuanceState, verifyWalletChallenge } from '../src/telorith-launch-evidence.mjs';

const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function encode(bytes) {
  let value = BigInt('0x' + bytes.toString('hex'));
  let encoded = '';
  while (value) {
    encoded = alphabet[Number(value % 58n)] + encoded;
    value /= 58n;
  }
  let leading = 0;
  while (bytes[leading] === 0) leading++;
  return '1'.repeat(leading) + encoded;
}

test('wallet proof binds a signature to recipient, role, network and expiry', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const raw = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32);
  const address = encode(raw);
  assert.deepEqual(decodeWallet(address), raw);
  assert.throws(() => decodeWallet('z'.repeat(44)), /address length/);
  const proof = issueWalletChallenge(address, 'founder', 1000);
  const signature = sign(null, Buffer.from(proof.message), privateKey);
  assert.equal(verifyWalletChallenge(proof, signature, 1100), true);
  assert.equal(verifyWalletChallenge(proof, signature, proof.expiresAt), false);
  assert.equal(verifyWalletChallenge({ ...proof, role: 'treasury' }, signature, 1100), false);
  assert.equal(verifyWalletChallenge({ ...proof, message: proof.message + '\nOther' }, signature, 1100), false);
  assert.equal(verifyWalletChallenge(issueWalletChallenge(address, 'founder', 1000), signature, 1100), false);
});

test('finalized issuance must match both allocations and revoked authorities', () => {
  const [mint, founder, treasury] = [5, 9, 12].map(fill => encode(Buffer.alloc(32, fill)));
  assert.deepEqual([issuance.founderRaw, issuance.treasuryRaw, issuance.supplyRaw], [100_000_000_000n, 900_000_000_000n, 1_000_000_000_000n]);
  const evidence = { finalized: true, expected: { mint, founder, treasury },
    mint: { address: mint, decimals: 6, supply: '1000000000000', mintAuthority: null, freezeAuthority: null },
    founderAccount: { mint, owner: founder, amount: '100000000000', state: 'initialized' },
    treasuryAccount: { mint, owner: treasury, amount: '900000000000', state: 'initialized' } };
  assert.equal(verifyIssuanceState(evidence), true);
  assert.equal(verifyIssuanceState({ ...evidence, finalized: false }), false);
  assert.equal(verifyIssuanceState({ ...evidence, mint: { ...evidence.mint, mintAuthority: founder } }), false);
  assert.equal(verifyIssuanceState({ ...evidence, mint: { ...evidence.mint, freezeAuthority: treasury } }), false);
  assert.equal(verifyIssuanceState({ ...evidence, founderAccount: { ...evidence.founderAccount, amount: '999' } }), false);
});
