import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { openQuantumKeyStore } from '../src/key-lifecycle.mjs';

const context = Buffer.from('qstamp-test');
const payload = Buffer.from('authenticated payload');

test('creation, rollover and revocation enforce signer scope and preserve historical verification', t => {
  const store = openQuantumKeyStore(':memory:', { storageKey: randomBytes(32) });
  t.after(store.close);
  const first = store.create('audit');
  const oldSignature = store.sign('audit', context, payload);
  assert.equal(oldSignature.id, first.id);
  assert.throws(() => store.create('audit'), /already exists/);
  assert.equal(store.verify('other', context, payload, oldSignature), false);
  assert.equal(store.verify('audit', context, Buffer.from('altered'), oldSignature), false);
  assert.throws(() => store.rotate('audit', 'unsafe-suite'), /Invalid signer or suite/);
  assert.equal(store.sign('audit', context, payload).id, first.id);
  const newer = store.rotate('audit');
  assert.notEqual(newer.id, first.id);
  assert.equal(store.sign('audit', context, payload).id, newer.id);
  assert.equal(store.verify('audit', context, payload, oldSignature), true);
  assert.equal(store.verify('audit', context, payload, { ...oldSignature, id: newer.id }), false);
  assert.equal(store.revoke(first.id).state, 'revoked');
  assert.equal(store.verify('audit', context, payload, oldSignature), false);
  store.revoke(newer.id);
  assert.throws(() => store.sign('audit', context, payload), /No usable active key/);
});

test('expiration remains effective across a clock rewind and requires rotation', t => {
  let time = 1000;
  const store = openQuantumKeyStore(':memory:', {
    storageKey: randomBytes(32), clock: () => time, maximumAgeMs: 100,
  });
  t.after(store.close);
  store.create('audit');
  time = 1100;
  assert.throws(() => store.sign('audit', context, payload), /No usable active key/);
  time = 1010;
  assert.throws(() => store.sign('audit', context, payload), /No usable active key/);
  assert.equal(store.status()[0].usableForSigning, false);
  assert.equal(store.rotate('audit').createdAt, 1100);
  assert.equal(store.status().filter(row => row.usableForSigning).length, 1);
});

test('wrong storage keys and tampered database bindings reject signing after reopen', t => {
  const directory = mkdtempSync(join(tmpdir(), 'qstamp-quantum-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'db');
  const key = randomBytes(32);
  let store = openQuantumKeyStore(path, { storageKey: key });
  const record = store.create('audit');
  store.close();
  assert.throws(() => openQuantumKeyStore(path, { storageKey: randomBytes(32) }), /authentication failed/);
  store = openQuantumKeyStore(path, { storageKey: key });
  assert.equal(store.sign('audit', context, payload).id, record.id);
  store.close();
  const connection = new DatabaseSync(path);
  connection.prepare('UPDATE qstamp_quantum_signing_keys SET suite = ? WHERE id = ?')
    .run('qstamp-v1-ed25519-slhdsa-sha2-128s', record.id);
  connection.close();
  store = openQuantumKeyStore(path, { storageKey: key });
  t.after(store.close);
  assert.throws(() => store.sign('audit', context, payload), /authentication failed/);
});

test('recovery authenticates the public registry and uses fresh signing keys', t => {
  const storageKey = randomBytes(32);
  const recoveryKey = randomBytes(32);
  const origin = openQuantumKeyStore(':memory:', { storageKey });
  t.after(origin.close);
  const denied = origin.create('compromised');
  const deniedSignature = origin.sign('compromised', context, payload);
  origin.revoke(denied.id);
  const surviving = origin.create('audit');
  const oldSignature = origin.sign('audit', context, payload);
  assert.throws(() => origin.exportRecoveryBackup(storageKey), /must differ/);
  const backup = origin.exportRecoveryBackup(recoveryKey);
  const replacement = openQuantumKeyStore(':memory:', { storageKey: randomBytes(32) });
  t.after(replacement.close);
  const modified = Buffer.from(backup.envelope);
  modified[14] ^= 1;
  assert.throws(() => replacement.restoreRecoveryBackup(recoveryKey, modified, backup.sha256), /digest mismatch/);
  const actualDigest = createHash('sha256').update(modified).digest('hex');
  assert.throws(() => replacement.restoreRecoveryBackup(recoveryKey, modified, actualDigest), /authentication failed/);
  assert.throws(() => replacement.restoreRecoveryBackup(randomBytes(32), backup.envelope, backup.sha256),
    /authentication failed/);
  const [rotated] = replacement.restoreRecoveryBackup(recoveryKey, backup.envelope, backup.sha256);
  assert.notEqual(rotated.id, surviving.id);
  assert.equal(replacement.verify('audit', context, payload, oldSignature), true);
  assert.equal(replacement.verify('compromised', context, payload, deniedSignature), false);
  assert.equal(replacement.sign('audit', context, payload).id, rotated.id);
  assert.throws(() => replacement.restoreRecoveryBackup(recoveryKey, backup.envelope, backup.sha256),
    /empty key store/);
});

test('hybrid KEM rotation retains old decryptions and revocation closes them', async t => {
  let time = 1000;
  const store = openQuantumKeyStore(':memory:', {
    storageKey: randomBytes(32), clock: () => time, maximumAgeMs: 100, decryptionRetentionMs: 50,
  });
  t.after(store.close);
  const first = await store.createEncryption('invoices');
  const firstEnvelope = await store.encrypt('invoices', context, payload);
  assert.equal(firstEnvelope.id, first.id);
  assert.deepEqual(await store.decrypt('invoices', context, firstEnvelope), payload);
  await assert.rejects(store.decrypt('other', context, firstEnvelope), /No retained decryption key/);
  await assert.rejects(store.decrypt('invoices', Buffer.from('other'), firstEnvelope), /authentication failed/);
  time = 1020;
  const second = await store.rotateEncryption('invoices');
  assert.equal((await store.encrypt('invoices', context, payload)).id, second.id);
  assert.deepEqual(await store.decrypt('invoices', context, firstEnvelope), payload);
  time = 1150;
  assert.equal(store.purgeExpiredEncryptionKeys(), 1);
  await assert.rejects(store.decrypt('invoices', context, firstEnvelope), /No retained decryption key/);
  assert.equal(store.revokeEncryption(second.id).state, 'revoked');
  await assert.rejects(store.encrypt('invoices', context, payload), /No usable active encryption key/);
});

test('hybrid KEM recovery preserves decrypt-only history, rotates active recipients and rejects wrong secrets', async t => {
  const recoveryKey = randomBytes(32);
  const original = openQuantumKeyStore(':memory:', { storageKey: randomBytes(32) });
  const restored = openQuantumKeyStore(':memory:', { storageKey: randomBytes(32) });
  t.after(original.close);
  t.after(restored.close);
  await original.createEncryption('invoices');
  const olderEnvelope = await original.encrypt('invoices', context, payload);
  await original.rotateEncryption('invoices');
  const activeEnvelope = await original.encrypt('invoices', context, payload);
  const backup = original.exportEncryptionBackup(recoveryKey);
  await assert.rejects(restored.restoreEncryptionBackup(randomBytes(32), backup.envelope, backup.sha256),
    /authentication failed/);
  const [newRecipient] = await restored.restoreEncryptionBackup(recoveryKey, backup.envelope, backup.sha256);
  assert.notEqual(newRecipient.id, activeEnvelope.id);
  assert.deepEqual(await restored.decrypt('invoices', context, olderEnvelope), payload);
  assert.deepEqual(await restored.decrypt('invoices', context, activeEnvelope), payload);
  assert.equal((await restored.encrypt('invoices', context, payload)).id, newRecipient.id);
  await assert.rejects(restored.restoreEncryptionBackup(recoveryKey, backup.envelope, backup.sha256),
    /empty encryption key store/);
});
