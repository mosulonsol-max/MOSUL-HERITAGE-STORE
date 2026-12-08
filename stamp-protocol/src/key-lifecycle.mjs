import {
  createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey,
  randomBytes, randomUUID, timingSafeEqual, webcrypto,
} from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  decryptQstampPayload, encryptQstampPayload, generateQstampSigningKeys, quantumSuites, signQstampPayload, verifyQstampPayload,
} from './quantum.mjs';

const nonceSize = 12;
const tagSize = 16;
const storageScope = Buffer.from('qstamp:quantum:online-wrapping-key-check:v1');
const storageMarker = Buffer.from('qstamp:quantum:key-store');
const backupScope = Buffer.from('qstamp:quantum:public-registry-backup:v1');
const kemBackupScope = Buffer.from('qstamp:quantum:kem-registry-backup:v1');
const kemAlgorithm = 'MLKEM768-X25519';
const { subtle } = webcrypto;
const maxBackupBytes = 4 * 1024 * 1024;
const defaultAge = 90 * 24 * 60 * 60 * 1000;
const keyName = /^[a-z][a-z0-9_-]{0,63}$/;
const recordId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const suites = new Set(quantumSuites.signing);
const privateSizeLimit = 8192;
const statuses = new Set(['active', 'retired', 'revoked']);

function checkKey(key) {
  if (!(key instanceof Uint8Array) || key.byteLength !== 32) throw new TypeError('Expected a 32-byte AES key');
  return Buffer.from(key);
}

function validTime(value) {
  return Number.isSafeInteger(value) && value >= 0 && value <= 8_640_000_000_000_000;
}

function checkTime(value) {
  if (!validTime(value)) throw new TypeError('Invalid clock or timestamp');
  return value;
}

function seal(key, scope, plaintext) {
  const nonce = randomBytes(nonceSize);
  const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: tagSize });
  cipher.setAAD(scope);
  return Buffer.concat([nonce, cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
}

function open(key, scope, blob) {
  if (!(blob instanceof Uint8Array) || blob.byteLength < nonceSize + tagSize) {
    throw new Error('Invalid encrypted quantum key data');
  }
  const buffer = Buffer.from(blob);
  const decipher = createDecipheriv('aes-256-gcm', key, buffer.subarray(0, nonceSize), { authTagLength: tagSize });
  decipher.setAAD(scope);
  decipher.setAuthTag(buffer.subarray(-tagSize));
  const prefix = decipher.update(buffer.subarray(nonceSize, -tagSize));
  try {
    return Buffer.concat([prefix, decipher.final()]);
  } catch {
    throw new Error('Quantum key data authentication failed');
  } finally {
    prefix.fill(0);
  }
}

function keyScope({ id, name, suite, createdAt, expiresAt, classical, quantum }) {
  const publicHash = createHash('sha256').update(classical).update(quantum).digest('hex');
  return Buffer.from(JSON.stringify(['qstamp:hybrid-signing-key:v1', id, name, suite, createdAt, expiresAt, publicHash]));
}

function messageScope(id, context) {
  if (!(context instanceof Uint8Array) || context.byteLength === 0 || context.byteLength > 960) {
    throw new TypeError('Expected a nonempty signing context of at most 960 bytes');
  }
  return Buffer.concat([Buffer.from('qstamp:key:' + id + '\0'), context]);
}

function publicKeyPair(row) {
  return {
    classical: createPublicKey({ key: Buffer.from(row.classical), format: 'der', type: 'spki' }),
    quantum: createPublicKey({ key: Buffer.from(row.quantum), format: 'der', type: 'spki' }),
  };
}

function privateKeyPair(privateBytes) {
  const firstLength = privateBytes.readUInt32BE();
  if (firstLength === 0 || firstLength > privateSizeLimit || 4 + firstLength >= privateBytes.length ||
      privateBytes.length - 4 - firstLength > privateSizeLimit) throw new Error('Invalid packed signing keys');
  const key = der => createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
  return {
    classical: key(privateBytes.subarray(4, 4 + firstLength)),
    quantum: key(privateBytes.subarray(4 + firstLength)),
  };
}

function publicRecord(row) {
  const { id, name, suite, createdAt, expiresAt, state } = row;
  return { id, name, suite, createdAt, expiresAt, state,
    classical: Buffer.from(row.classical).toString('base64'),
    quantum: Buffer.from(row.quantum).toString('base64'),
  };
}

function readPublic(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 16384) throw new Error('Invalid public key');
  const result = Buffer.from(value, 'base64');
  if (result.toString('base64') !== value) throw new Error('Invalid public key encoding');
  return result;
}

function readRecord(record) {
  if (!record || typeof record.id !== 'string' || !recordId.test(record.id) ||
      typeof record.name !== 'string' || !keyName.test(record.name) ||
      !suites.has(record.suite) || !validTime(record.createdAt) || !validTime(record.expiresAt) ||
      record.expiresAt <= record.createdAt || !statuses.has(record.state)) throw new Error('Invalid recovery record');
  const row = { ...record, classical: readPublic(record.classical), quantum: readPublic(record.quantum) };
  const pair = publicKeyPair(row);
  const postQuantum = row.suite === quantumSuites.signing[0] ? 'ml-dsa-65' : 'slh-dsa-sha2-128s';
  if (pair.classical.asymmetricKeyType !== 'ed25519' || pair.quantum.asymmetricKeyType !== postQuantum) {
    throw new Error('Recovery key types do not match the suite');
  }
  return row;
}

function kemScope({ id, name, createdAt, expiresAt, decryptUntil, publicKey }) {
  return Buffer.from(JSON.stringify(['qstamp:hybrid-kem-key:v1', id, name, createdAt, expiresAt, decryptUntil,
    createHash('sha256').update(publicKey).digest('hex')]));
}

function publicEncryptionRecord({ id, name, createdAt, expiresAt, decryptUntil, state, publicKey }) {
  return { id, name, suite: quantumSuites.encryption, createdAt, expiresAt, decryptUntil, state,
    publicKey: Buffer.from(publicKey).toString('base64') };
}

async function makeKemMaterial() {
  const pair = await subtle.generateKey(kemAlgorithm, true, ['encapsulateKey', 'decapsulateKey']);
  return {
    publicKey: Buffer.from(await subtle.exportKey('raw-public', pair.publicKey)),
    seed: new Uint8Array(await subtle.exportKey('raw-seed', pair.privateKey)),
  };
}

export function openQuantumKeyStore(path, {
  storageKey, clock = Date.now, maximumAgeMs = defaultAge, decryptionRetentionMs = defaultAge,
} = {}) {
  if (!Number.isSafeInteger(maximumAgeMs) || maximumAgeMs <= 0 || !Number.isSafeInteger(decryptionRetentionMs) ||
      decryptionRetentionMs < 0 || typeof clock !== 'function') {
    throw new TypeError('Invalid quantum key-store policy');
  }
  const key = checkKey(storageKey);
  if (path !== ':memory:' && (typeof path !== 'string' || path.length === 0)) {
    key.fill(0);
    throw new TypeError('Expected a SQLite filesystem path or :memory:');
  }
  let db;
  try {
    db = new DatabaseSync(path);
    db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS qstamp_key_storage (
        id INTEGER PRIMARY KEY CHECK(id = 1), key_check BLOB NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS qstamp_key_clock (
        id INTEGER PRIMARY KEY CHECK(id = 1), observed INTEGER NOT NULL
      ) STRICT;
      INSERT OR IGNORE INTO qstamp_key_clock VALUES (1, 0);
      CREATE TABLE IF NOT EXISTS qstamp_quantum_signing_keys (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, suite TEXT NOT NULL,
        created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL CHECK(expires_at > created_at),
        state TEXT NOT NULL CHECK(state IN ('active', 'retired', 'revoked')),
        classical BLOB NOT NULL, quantum BLOB NOT NULL, private_blob BLOB,
        CHECK((state = 'active') = (private_blob IS NOT NULL))
      ) STRICT;
      CREATE UNIQUE INDEX IF NOT EXISTS qstamp_one_active_quantum_signer
        ON qstamp_quantum_signing_keys(name) WHERE state = 'active';
      CREATE TABLE IF NOT EXISTS qstamp_quantum_encryption_keys (
        id TEXT PRIMARY KEY, name TEXT NOT NULL,
        created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL CHECK(expires_at > created_at),
        decrypt_until INTEGER NOT NULL CHECK(decrypt_until >= expires_at),
        state TEXT NOT NULL CHECK(state IN ('active', 'retired', 'revoked')),
        public_key BLOB NOT NULL, private_blob BLOB,
        CHECK((state <> 'revoked') = (private_blob IS NOT NULL))
      ) STRICT;
      CREATE UNIQUE INDEX IF NOT EXISTS qstamp_one_active_quantum_recipient
        ON qstamp_quantum_encryption_keys(name) WHERE state = 'active';
    `);
    db.prepare('INSERT OR IGNORE INTO qstamp_key_storage VALUES (1, ?)').run(seal(key, storageScope, storageMarker));
    const stored = db.prepare('SELECT key_check AS keyCheck FROM qstamp_key_storage WHERE id = 1').get();
    const decoded = open(key, storageScope, stored.keyCheck);
    try {
      if (decoded.length !== storageMarker.length || !timingSafeEqual(decoded, storageMarker)) {
        throw new Error('Quantum key-store authentication failed');
      }
    } finally {
      decoded.fill(0);
    }
  } catch (error) {
    db?.close();
    key.fill(0);
    throw error;
  }
  const selectColumns = 'id, name, suite, created_at AS createdAt, expires_at AS expiresAt, state, classical, quantum';
  const readKey = db.prepare(`SELECT ${selectColumns}, private_blob AS encryptedKey FROM qstamp_quantum_signing_keys WHERE id = ?`);
  const readActive = db.prepare(`SELECT ${selectColumns}, private_blob AS encryptedKey FROM qstamp_quantum_signing_keys WHERE name = ? AND state = 'active'`);
  const readAll = db.prepare(`SELECT ${selectColumns} FROM qstamp_quantum_signing_keys ORDER BY created_at, id`);
  const observe = db.prepare('UPDATE qstamp_key_clock SET observed = MAX(observed, ?) WHERE id = 1 RETURNING observed');
  const insert = db.prepare('INSERT INTO qstamp_quantum_signing_keys VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const transition = db.prepare('UPDATE qstamp_quantum_signing_keys SET state = ?, private_blob = NULL WHERE id = ?');
  const now = () => observe.get(checkTime(clock())).observed;
  const kemFields = `id, name, created_at AS createdAt, expires_at AS expiresAt,
    decrypt_until AS decryptUntil, state, public_key AS publicKey, private_blob AS encryptedKey`;
  const readKem = db.prepare(`SELECT ${kemFields} FROM qstamp_quantum_encryption_keys WHERE id = ?`);
  const activeKem = db.prepare(`SELECT ${kemFields} FROM qstamp_quantum_encryption_keys WHERE name = ? AND state = 'active'`);
  const listKem = db.prepare(`SELECT ${kemFields} FROM qstamp_quantum_encryption_keys ORDER BY created_at, id`);
  const insertKem = db.prepare('INSERT INTO qstamp_quantum_encryption_keys VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  const retireKem = db.prepare("UPDATE qstamp_quantum_encryption_keys SET state = 'retired' WHERE id = ?");
  const revokeKem = db.prepare("UPDATE qstamp_quantum_encryption_keys SET state = 'revoked', private_blob = NULL WHERE id = ?");
  const purgeKem = db.prepare("UPDATE qstamp_quantum_encryption_keys SET state = 'revoked', private_blob = NULL WHERE decrypt_until <= ? AND state <> 'revoked'");

  function atomic(callback) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = callback();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function issue(name, suite, createdAt) {
    if (typeof name !== 'string' || !keyName.test(name) || !suites.has(suite)) throw new TypeError('Invalid signer or suite');
    const { publicKeys, privateKeys } = generateQstampSigningKeys(suite);
    const row = {
      id: randomUUID(), name, suite, createdAt, expiresAt: checkTime(createdAt + maximumAgeMs), state: 'active',
      classical: publicKeys.classical.export({ type: 'spki', format: 'der' }),
      quantum: publicKeys.quantum.export({ type: 'spki', format: 'der' }),
    };
    const first = privateKeys.classical.export({ type: 'pkcs8', format: 'der' });
    const second = privateKeys.quantum.export({ type: 'pkcs8', format: 'der' });
    const size = Buffer.alloc(4);
    size.writeUInt32BE(first.length);
    const plaintext = Buffer.concat([size, first, second]);
    try {
      insert.run(row.id, name, suite, row.createdAt, row.expiresAt, row.state, row.classical, row.quantum,
        seal(key, keyScope(row), plaintext));
      return publicRecord(row);
    } finally {
      first.fill(0);
      second.fill(0);
      plaintext.fill(0);
    }
  }

  function useRecoveryKey(value, callback) {
    const recoveryKey = checkKey(value);
    try {
      if (timingSafeEqual(key, recoveryKey)) throw new Error('Recovery key must differ from the online storage key');
      return callback(recoveryKey);
    } finally {
      recoveryKey.fill(0);
    }
  }

  function persistKem(row, rawSeed) {
    insertKem.run(row.id, row.name, row.createdAt, row.expiresAt, row.decryptUntil, row.state, row.publicKey,
      rawSeed ? seal(key, kemScope(row), rawSeed) : null);
    return publicEncryptionRecord(row);
  }

  function issueKem(name, material, createdAt) {
    const expiresAt = checkTime(createdAt + maximumAgeMs);
    return persistKem({ id: randomUUID(), name, createdAt, expiresAt,
      decryptUntil: checkTime(expiresAt + decryptionRetentionMs), state: 'active',
      publicKey: material.publicKey }, material.seed);
  }

  async function changeKem(name, rotate) {
    if (typeof name !== 'string' || !keyName.test(name)) throw new TypeError('Invalid encryption recipient');
    const material = await makeKemMaterial();
    try {
      return atomic(() => {
        const previous = activeKem.get(name);
        if (rotate && !previous) throw new Error('No active encryption key to rotate');
        if (!rotate && previous) throw new Error('An active encryption key already exists');
        if (previous) retireKem.run(previous.id);
        return issueKem(name, material, now());
      });
    } finally {
      material.seed.fill(0);
    }
  }

  return Object.freeze({
    createEncryption: name => changeKem(name, false),
    rotateEncryption: name => changeKem(name, true),
    revokeEncryption(id) {
      return atomic(() => {
        if (typeof id !== 'string' || !recordId.test(id)) throw new TypeError('Invalid encryption key identifier');
        const row = readKem.get(id);
        if (!row) throw new Error('Unknown encryption key');
        revokeKem.run(id);
        return publicEncryptionRecord({ ...row, state: 'revoked' });
      });
    },
    purgeExpiredEncryptionKeys() {
      return atomic(() => Number(purgeKem.run(now()).changes));
    },
    encryptionStatus() {
      return atomic(() => {
        const current = now();
        return listKem.all().map(row => ({ ...publicEncryptionRecord(row),
          usableForEncryption: row.state === 'active' && current < row.expiresAt,
          usableForDecryption: row.state !== 'revoked' && current < row.decryptUntil,
        }));
      });
    },
    async encrypt(name, context, payload) {
      if (typeof name !== 'string' || !keyName.test(name)) throw new TypeError('Invalid encryption recipient');
      const entry = atomic(() => {
        const current = now();
        const row = activeKem.get(name);
        return row && current < row.expiresAt ? row : null;
      });
      if (!entry) throw new Error('No usable active encryption key; issue or rotate the recipient');
      const publicKey = await subtle.importKey('raw-public', entry.publicKey, kemAlgorithm, false, ['encapsulateKey']);
      const result = await encryptQstampPayload(publicKey, messageScope(entry.id, context), payload);
      const stillCurrent = atomic(() => {
        const current = now();
        return activeKem.get(name)?.id === entry.id && current < entry.expiresAt;
      });
      if (!stillCurrent) throw new Error('Encryption key changed during operation');
      return { id: entry.id, ...result };
    },
    async decrypt(name, context, envelope) {
      if (typeof name !== 'string' || !keyName.test(name) || typeof envelope?.id !== 'string' ||
          !recordId.test(envelope.id)) throw new TypeError('Invalid encryption recipient or envelope');
      const id = envelope.id;
      function readUsable() {
        const current = now();
        const row = readKem.get(id);
        return row && row.name === name && row.state !== 'revoked' && current < row.decryptUntil ? row : null;
      }
      const scoped = messageScope(id, context);
      const entry = atomic(readUsable);
      if (!entry) throw new Error('No retained decryption key for this envelope');
      const seed = open(key, kemScope(entry), entry.encryptedKey);
      let privateKey;
      try {
        privateKey = await subtle.importKey('raw-seed', seed, kemAlgorithm, false, ['decapsulateKey']);
      } finally {
        seed.fill(0);
      }
      const result = await decryptQstampPayload(privateKey, scoped, envelope);
      if (!atomic(readUsable)) {
        result.fill(0);
        throw new Error('Decryption key changed during operation');
      }
      return result;
    },
    exportEncryptionBackup(recoveryKey) {
      return useRecoveryKey(recoveryKey, secret => atomic(() => {
        const observedAt = now();
        const records = listKem.all().map(row => {
          const keepSeed = row.state !== 'revoked' && observedAt < row.decryptUntil;
          const record = publicEncryptionRecord({ ...row, state: keepSeed ? row.state : 'revoked' });
          if (!keepSeed) return record;
          const seed = open(key, kemScope(row), row.encryptedKey);
          try {
            return { ...record, wrappedSeed: seal(secret, kemScope(row), seed).toString('base64') };
          } finally {
            seed.fill(0);
          }
        });
        const plaintext = Buffer.from(JSON.stringify({ version: 1, observedAt, records }));
        if (plaintext.length > maxBackupBytes) throw new Error('Quantum registry exceeds backup size limit');
        const envelope = seal(secret, kemBackupScope, plaintext);
        return { envelope, sha256: createHash('sha256').update(envelope).digest('hex') };
      }));
    },
    async restoreEncryptionBackup(recoveryKey, envelope, expectedSha256) {
      if (!(envelope instanceof Uint8Array) || envelope.byteLength > maxBackupBytes + nonceSize + tagSize ||
          typeof expectedSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(expectedSha256)) {
        throw new TypeError('Invalid recovery envelope or pinned digest');
      }
      const digest = createHash('sha256').update(envelope).digest();
      if (!timingSafeEqual(digest, Buffer.from(expectedSha256, 'hex'))) throw new Error('Recovery digest mismatch');
      const records = useRecoveryKey(recoveryKey, secret => {
        const data = JSON.parse(open(secret, kemBackupScope, envelope).toString('utf8'));
        if (data?.version !== 1 || !validTime(data.observedAt) || !Array.isArray(data.records)) {
          throw new Error('Invalid recovery payload');
        }
        return data;
      });
      const replacements = new Map();
      try {
        for (const row of records.records) {
          if (!row || typeof row.id !== 'string' || !recordId.test(row.id) ||
              typeof row.name !== 'string' || !keyName.test(row.name) || row.suite !== quantumSuites.encryption ||
              !statuses.has(row.state) || !validTime(row.createdAt) || !validTime(row.expiresAt) ||
              !validTime(row.decryptUntil) || row.expiresAt <= row.createdAt || row.decryptUntil < row.expiresAt ||
              row.createdAt > records.observedAt) throw new Error('Invalid encryption recovery record');
          if (row.state === 'active') {
            if (replacements.has(row.name)) throw new Error('Duplicate active encryption recipient');
            replacements.set(row.name, await makeKemMaterial());
          }
        }
        return useRecoveryKey(recoveryKey, secret => atomic(() => {
          if (listKem.get()) throw new Error('Recovery requires an empty encryption key store');
          const current = observe.get(Math.max(checkTime(clock()), records.observedAt)).observed;
          for (const record of records.records) {
            const publicKey = readPublic(record.publicKey);
            if (publicKey.byteLength !== 1216) throw new Error('Invalid hybrid KEM public key');
            const state = record.state === 'revoked' || current >= record.decryptUntil ? 'revoked' : 'retired';
            const row = { ...record, state, publicKey };
            const seed = state === 'revoked' ? null : open(secret, kemScope(row), readPublic(record.wrappedSeed));
            try {
              if (seed && seed.byteLength !== 32) throw new Error('Invalid hybrid KEM seed');
              persistKem(row, seed);
            } finally {
              seed?.fill(0);
            }
          }
          return [...replacements].map(([name, material]) => issueKem(name, material, current));
        }));
      } finally {
        for (const material of replacements.values()) material.seed.fill(0);
      }
    },
    create(name, suite = quantumSuites.signing[0]) {
      return atomic(() => {
        if (typeof name !== 'string' || !keyName.test(name)) throw new TypeError('Invalid signer');
        if (readActive.get(name)) throw new Error('An active signing key already exists');
        return issue(name, suite, now());
      });
    },
    rotate(name, suite) {
      return atomic(() => {
        if (typeof name !== 'string' || !keyName.test(name)) throw new TypeError('Invalid signer');
        const previous = readActive.get(name);
        if (!previous) throw new Error('No active signing key to rotate');
        transition.run('retired', previous.id);
        return issue(name, suite ?? previous.suite, now());
      });
    },
    revoke(id) {
      return atomic(() => {
        if (typeof id !== 'string' || !recordId.test(id)) throw new TypeError('Invalid signing key identifier');
        const record = readKey.get(id);
        if (!record) throw new Error('Unknown signing key');
        transition.run('revoked', id);
        return publicRecord({ ...record, state: 'revoked' });
      });
    },
    sign(name, context, payload) {
      const result = atomic(() => {
        if (typeof name !== 'string' || !keyName.test(name)) throw new TypeError('Invalid signer');
        const current = now();
        const entry = readActive.get(name);
        if (!entry || current >= entry.expiresAt) return null;
        const plaintext = open(key, keyScope(entry), entry.encryptedKey);
        try {
          return { id: entry.id, ...signQstampPayload(entry.suite, privateKeyPair(plaintext),
            messageScope(entry.id, context), payload) };
        } finally {
          plaintext.fill(0);
        }
      });
      if (!result) throw new Error('No usable active key; issue or rotate the signer');
      return result;
    },
    verify(name, context, payload, signature) {
      if (typeof name !== 'string' || !keyName.test(name)) throw new TypeError('Invalid signer');
      if (typeof signature?.id !== 'string' || !recordId.test(signature.id)) return false;
      const row = readKey.get(signature.id);
      if (!row || row.name !== name || row.state === 'revoked') return false;
      return verifyQstampPayload(row.suite, publicKeyPair(row), messageScope(row.id, context), payload, signature);
    },
    status() {
      return atomic(() => {
        const current = now();
        return readAll.all().map(row => ({
          ...publicRecord(row), usableForSigning: row.state === 'active' && current < row.expiresAt,
        }));
      });
    },
    exportRecoveryBackup(recoveryKey) {
      return useRecoveryKey(recoveryKey, secret => atomic(() => {
        const plaintext = Buffer.from(JSON.stringify({ version: 1, observedAt: now(),
          records: readAll.all().map(publicRecord) }));
        if (plaintext.length > maxBackupBytes) throw new Error('Quantum registry exceeds backup size limit');
        const envelope = seal(secret, backupScope, plaintext);
        return { envelope, sha256: createHash('sha256').update(envelope).digest('hex') };
      }));
    },
    restoreRecoveryBackup(recoveryKey, envelope, expectedSha256) {
      if (!(envelope instanceof Uint8Array) || envelope.byteLength > maxBackupBytes + nonceSize + tagSize ||
          typeof expectedSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(expectedSha256)) {
        throw new TypeError('Invalid recovery envelope or pinned digest');
      }
      const digest = createHash('sha256').update(envelope).digest();
      if (!timingSafeEqual(digest, Buffer.from(expectedSha256, 'hex'))) throw new Error('Recovery digest mismatch');
      return useRecoveryKey(recoveryKey, secret => {
        const data = JSON.parse(open(secret, backupScope, envelope).toString('utf8'));
        if (data?.version !== 1 || !validTime(data.observedAt) || !Array.isArray(data.records)) {
          throw new Error('Invalid recovery payload');
        }
        const records = data.records.map(readRecord);
        return atomic(() => {
          if (readAll.get()) throw new Error('Recovery requires an empty key store');
          const current = observe.get(Math.max(checkTime(clock()), data.observedAt)).observed;
          const replacements = [];
          for (const row of records) {
            insert.run(row.id, row.name, row.suite, row.createdAt, row.expiresAt,
              row.state === 'active' ? 'retired' : row.state, row.classical, row.quantum, null);
            if (row.state === 'active') replacements.push(issue(row.name, row.suite, current));
          }
          return replacements;
        });
      });
    },
    close() {
      db.close();
      key.fill(0);
    },
  });
}
