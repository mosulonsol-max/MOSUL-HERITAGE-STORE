import assert from 'node:assert/strict';
import { createPrivateKey, createPublicKey, decapsulate, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  decryptQstampPayload,
  encryptQstampPayload,
  generateQstampEncryptionKeys,
  generateQstampSigningKeys,
  quantumSuites,
  signQstampPayload,
  verifyQstampPayload,
} from '../src/quantum.mjs';

const context = Buffer.from('qstamp-test:receipt:0001');
const payload = Buffer.from('receipt data');

function tamper(value) {
  const changed = Buffer.from(value);
  changed[0] ^= 1;
  return changed;
}

for (const suite of quantumSuites.signing) {
  test(`${suite} verifies both signatures and binds payload and context`, () => {
    const { publicKeys, privateKeys } = generateQstampSigningKeys(suite);
    const signatures = signQstampPayload(suite, privateKeys, context, payload);
    assert.equal(verifyQstampPayload(suite, publicKeys, context, payload, signatures), true);
    assert.equal(verifyQstampPayload(suite, publicKeys, context, tamper(payload), signatures), false);
    assert.equal(verifyQstampPayload(suite, publicKeys, tamper(context), payload, signatures), false);
  });

  test(`${suite} rejects stripped, tampered, displaced and downgraded signatures`, () => {
    const { publicKeys, privateKeys } = generateQstampSigningKeys(suite);
    const signatures = signQstampPayload(suite, privateKeys, context, payload);
    const valid = (candidate) => verifyQstampPayload(suite, publicKeys, context, payload, candidate);
    assert.equal(valid({ suite, classical: signatures.classical }), false);
    assert.equal(valid({ suite, quantum: signatures.quantum }), false);
    assert.equal(valid({ ...signatures, classical: tamper(signatures.classical) }), false);
    assert.equal(valid({ ...signatures, quantum: tamper(signatures.quantum) }), false);
    const otherSigner = generateQstampSigningKeys(suite);
    const unrelated = signQstampPayload(suite, otherSigner.privateKeys, context, payload);
    assert.equal(valid({ ...signatures, quantum: unrelated.quantum }), false);
    const otherSuite = quantumSuites.signing.find((candidate) => candidate !== suite);
    assert.equal(valid({ ...signatures, suite: otherSuite }), false);
    assert.throws(() => signQstampPayload(otherSuite, privateKeys, context, payload), /key types/);
    assert.throws(() => signQstampPayload('ed25519', privateKeys, context, payload), /Unsupported/);
    assert.throws(() => signQstampPayload('__proto__', privateKeys, context, payload), /Unsupported/);
  });
}

test('ML-KEM-768 + X25519 envelope encrypts and decrypts with distinct encapsulations', async () => {
  const { publicKey, privateKey } = await generateQstampEncryptionKeys();
  assert.equal(privateKey.extractable, false);
  const first = await encryptQstampPayload(publicKey, context, payload);
  const second = await encryptQstampPayload(publicKey, context, payload);
  assert.equal(first.suite, quantumSuites.encryption);
  assert.notDeepEqual(first.encapsulatedKey, second.encapsulatedKey);
  assert.notDeepEqual(first.ciphertext, second.ciphertext);
  assert.deepEqual(await decryptQstampPayload(privateKey, context, first), payload);
  assert.deepEqual(await decryptQstampPayload(privateKey, context, second), payload);
});

test('hybrid envelope fails closed on tampering, wrong context, wrong key and suite downgrade', async () => {
  const { publicKey, privateKey } = await generateQstampEncryptionKeys();
  const { privateKey: unrelatedKey } = await generateQstampEncryptionKeys();
  const envelope = await encryptQstampPayload(publicKey, context, payload);
  const authenticationError = /authentication failed/;
  for (const field of ['iv', 'ciphertext', 'encapsulatedKey']) {
    await assert.rejects(decryptQstampPayload(privateKey, context, {
      ...envelope,
      [field]: tamper(envelope[field]),
    }), authenticationError);
  }
  await assert.rejects(decryptQstampPayload(privateKey, tamper(context), envelope), authenticationError);
  await assert.rejects(decryptQstampPayload(unrelatedKey, context, envelope), authenticationError);
  await assert.rejects(decryptQstampPayload(privateKey, context, {
    ...envelope,
    suite: 'qstamp-v1-x25519-aes256gcm',
  }), /Invalid QSTAMP encrypted envelope/);
  await assert.rejects(decryptQstampPayload(privateKey, context, {
    ...envelope,
    encapsulatedKey: envelope.encapsulatedKey.subarray(1),
  }), /Invalid QSTAMP encrypted envelope/);
});

// Numerical sample vectors from NIST ACVP. The fixture records upstream commit,
// group and case for each vector. This exercises provider operations directly.
const acvp = JSON.parse(readFileSync(new URL('fixtures/quantum-acvp.json', import.meta.url), 'utf8'));
const decode = (data) => Buffer.from(data, acvp.encoding);

// DER PKCS#8 for ML-KEM-768 with an implicit [0] tag and 64-byte seed.
// DER SPKI for ML-DSA-65 and SLH-DSA-SHA2-128s raw public keys.
const mlKemSeedHeader = Buffer.from('3054020100300b060960864801650304040204428040', 'hex');
const signaturePublicKeyHeaders = {
  'ML-DSA-65': Buffer.from('308207b2300b0609608648016503040312038207a100', 'hex'),
  'SLH-DSA-SHA2-128s': Buffer.from('3030300b0609608648016503040314032100', 'hex'),
};

for (const vector of acvp.decapsulation) {
  test(`FIPS 203 ML-KEM-768 ACVP ${vector.tgId}/${vector.tcId} ${vector.reason}`, () => {
    const privateKey = createPrivateKey({
      key: Buffer.concat([mlKemSeedHeader, decode(vector.d), decode(vector.z)]),
      format: 'der',
      type: 'pkcs8',
    });
    assert.deepEqual(decapsulate(privateKey, decode(vector.c)), decode(vector.k));
  });
}

for (const vector of acvp.signatures) {
  test(`${vector.parameterSet} ACVP ${vector.tgId}/${vector.tcId} expects ${vector.testPassed}`, () => {
    const key = createPublicKey({
      key: Buffer.concat([signaturePublicKeyHeaders[vector.parameterSet], decode(vector.pk)]),
      format: 'der',
      type: 'spki',
    });
    assert.equal(verify(null, decode(vector.message), {
      key,
      context: decode(vector.context),
    }, decode(vector.signature)), vector.testPassed);
  });
}
