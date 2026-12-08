import { open, writeFile } from 'node:fs/promises';
import { openQuantumKeyStore } from '../src/key-lifecycle.mjs';

process.umask(0o077);
const [action, database, keyFile, ...args] = process.argv.slice(2);

async function readSecret(path) {
  const handle = await open(path, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size !== 32 || (stat.mode & 0o077) !== 0) {
      throw new Error('Use a private file containing exactly 32 binary key bytes');
    }
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

if (!database || database === ':memory:' || database.startsWith('file:') || !keyFile ||
    !['status', 'create', 'rotate', 'revoke', 'backup', 'restore',
      'kem-status', 'kem-create', 'kem-rotate', 'kem-revoke', 'kem-purge', 'kem-backup', 'kem-restore'].includes(action)) {
  throw new Error('Usage: node scripts/quantum-keys.mjs ACTION DATABASE PRIVATE_STORAGE_KEY_FILE [ARGUMENTS]');
}
const storageKey = await readSecret(keyFile);
try {
  const registry = openQuantumKeyStore(database, { storageKey });
  try {
    let result;
    switch (action) {
      case 'status': result = registry.status(); break;
      case 'create': result = registry.create(...args); break;
      case 'rotate': result = registry.rotate(...args); break;
      case 'revoke': result = registry.revoke(...args); break;
      case 'kem-status': result = registry.encryptionStatus(); break;
      case 'kem-create': result = await registry.createEncryption(...args); break;
      case 'kem-rotate': result = await registry.rotateEncryption(...args); break;
      case 'kem-revoke': result = registry.revokeEncryption(...args); break;
      case 'kem-purge': result = registry.purgeExpiredEncryptionKeys(); break;
      case 'backup':
      case 'kem-backup':
      case 'restore':
      case 'kem-restore': {
        const isKem = action.startsWith('kem-');
        const restoring = action.endsWith('restore');
        const [recoveryKeyFile, envelopeFile, digest] = args;
        if (!recoveryKeyFile || !envelopeFile || (restoring && !/^[a-f0-9]{64}$/.test(digest))) {
          throw new Error('Provide a private recovery key file, envelope path and, for restore, the pinned SHA-256 digest');
        }
        const recoveryKey = await readSecret(recoveryKeyFile);
        try {
          if (!restoring) {
            const { envelope, sha256 } = isKem
              ? registry.exportEncryptionBackup(recoveryKey)
              : registry.exportRecoveryBackup(recoveryKey);
            await writeFile(envelopeFile, envelope, { flag: 'wx', mode: 0o600 });
            result = { sha256 };
          } else {
            const handle = await open(envelopeFile, 'r');
            try {
              const stat = await handle.stat();
              if (!stat.isFile() || stat.size > 16 * 1024 * 1024) throw new Error('Invalid recovery envelope file');
              const envelope = await handle.readFile();
              result = isKem ? await registry.restoreEncryptionBackup(recoveryKey, envelope, digest)
                : registry.restoreRecoveryBackup(recoveryKey, envelope, digest);
            } finally {
              await handle.close();
            }
          }
        } finally {
          recoveryKey.fill(0);
        }
        break;
      }
    }
    console.log(JSON.stringify(result, null, 2));
  } finally {
    registry.close();
  }
} finally {
  storageKey.fill(0);
}
