import { generateKeyPairSync, sign, verify, webcrypto } from 'node:crypto';

const { subtle } = webcrypto;
const kemAlgorithm = 'MLKEM768-X25519';
const encryptionSuite = 'qstamp-v1-mlkem768-x25519-aes256gcm';
const cipher = { name: 'AES-GCM', length: 256 };
const maxPayloadBytes = 1024 * 1024;

const signingSuites = Object.freeze({
  'qstamp-v1-ed25519-mldsa65': Object.freeze({ quantum: 'ml-dsa-65', signatureBytes: 3309 }),
  'qstamp-v1-ed25519-slhdsa-sha2-128s': Object.freeze({
    quantum: 'slh-dsa-sha2-128s',
    signatureBytes: 7856,
  }),
});

export const quantumSuites = Object.freeze({
  encryption: encryptionSuite,
  signing: Object.freeze(Object.keys(signingSuites)),
});

function signingSuite(suite) {
  if (typeof suite !== 'string' || !Object.hasOwn(signingSuites, suite)) {
    throw new TypeError('Unsupported QSTAMP signing suite');
  }
  return signingSuites[suite];
}

function checkedBytes(value, max, field) {
  if (!(value instanceof Uint8Array) || value.byteLength > max) {
    throw new TypeError(`${field} must be a byte array of at most ${max} bytes`);
  }
  return Buffer.from(value);
}

function transcript(suite, context) {
  const scope = checkedBytes(context, 1024, 'Context');
  if (scope.length === 0) throw new TypeError('QSTAMP crypto context must be nonempty');
  return Buffer.concat([Buffer.from(suite + '\\x00' + scope.length + '\\x00'), scope]);
}

function hasByteLength(value, length) {
  return value instanceof Uint8Array && value.byteLength === length;
}

function validateSigningKeys(keys, suite, type) {
  if (keys?.classical?.type !== type || keys.classical.asymmetricKeyType !== 'ed25519' ||
      keys?.quantum?.type !== type || keys.quantum.asymmetricKeyType !== suite.quantum) {
    throw new TypeError('Incorrect QSTAMP signing key types');
  }
}

export function generateQstampSigningKeys(suite) {
  const { quantum } = signingSuite(suite);
  const classical = generateKeyPairSync('ed25519');
  const postQuantum = generateKeyPairSync(quantum);
  return {
    publicKeys: { classical: classical.publicKey, quantum: postQuantum.publicKey },
    privateKeys: { classical: classical.privateKey, quantum: postQuantum.privateKey },
  };
}

export function signQstampPayload(suite, privateKeys, context, payload) {
  validateSigningKeys(privateKeys, signingSuite(suite), 'private');
  const message = Buffer.concat([transcript(suite, context), checkedBytes(payload, maxPayloadBytes, 'Payload')]);
  return {
    suite,
    classical: sign(null, message, privateKeys.classical),
    quantum: sign(null, message, privateKeys.quantum),
  };
}

// Select the expected suite, context and public keys from trusted application state.
export function verifyQstampPayload(suite, publicKeys, context, payload, signatures) {
  const parameters = signingSuite(suite);
  validateSigningKeys(publicKeys, parameters, 'public');
  const message = Buffer.concat([transcript(suite, context), checkedBytes(payload, maxPayloadBytes, 'Payload')]);
  return signatures?.suite === suite &&
    hasByteLength(signatures.classical, 64) &&
    hasByteLength(signatures.quantum, parameters.signatureBytes) &&
    verify(null, message, publicKeys.classical, signatures.classical) &&
    verify(null, message, publicKeys.quantum, signatures.quantum);
}

export function generateQstampEncryptionKeys() {
  return subtle.generateKey(kemAlgorithm, false, ['encapsulateKey', 'decapsulateKey']);
}

// This envelope provides confidentiality and tamper detection. Authenticate the
// recipient public key through trusted distribution and sign separately if needed.
export async function encryptQstampPayload(publicKey, context, payload) {
  const additionalData = transcript(encryptionSuite, context);
  const plaintext = checkedBytes(payload, maxPayloadBytes, 'Payload');
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const { sharedKey, ciphertext: encapsulatedKey } =
    await subtle.encapsulateKey(kemAlgorithm, publicKey, cipher, false, ['encrypt']);
  const ciphertext = await subtle.encrypt({ name: cipher.name, iv, additionalData }, sharedKey, plaintext);
  return {
    suite: encryptionSuite,
    iv: Buffer.from(iv),
    encapsulatedKey: Buffer.from(encapsulatedKey),
    ciphertext: Buffer.from(ciphertext),
  };
}

export async function decryptQstampPayload(privateKey, context, envelope) {
  const additionalData = transcript(encryptionSuite, context);
  if (envelope?.suite !== encryptionSuite || !hasByteLength(envelope.iv, 12) ||
      !hasByteLength(envelope.encapsulatedKey, 1120) || envelope.ciphertext?.byteLength < 16) {
    throw new Error('Invalid QSTAMP encrypted envelope');
  }
  const ciphertext = checkedBytes(envelope.ciphertext, maxPayloadBytes + 16, 'Ciphertext');
  const iv = Buffer.from(envelope.iv);
  const encapsulatedKey = Buffer.from(envelope.encapsulatedKey);
  try {
    const key = await subtle.decapsulateKey(kemAlgorithm, privateKey, encapsulatedKey, cipher, false, ['decrypt']);
    return Buffer.from(await subtle.decrypt({ name: cipher.name, iv, additionalData }, key, ciphertext));
  } catch {
    throw new Error('QSTAMP encrypted envelope authentication failed');
  }
}
