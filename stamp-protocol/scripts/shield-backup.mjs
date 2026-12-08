import { DatabaseSync, backup } from 'node:sqlite';
import { chmod, link, mkdtemp, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

const [sourceName, targetName] = process.argv.slice(2);
if (!sourceName || !targetName || sourceName === ':memory:' || targetName === ':memory:') {
  throw new Error('Usage: node scripts/shield-backup.mjs SOURCE_DATABASE NEW_DATABASE');
}
const source = resolve(sourceName);
const target = resolve(targetName);
if (source === target || !(await stat(source)).isFile()) throw new Error('An existing source file and a new destination are required');
const directory = await mkdtemp(join(dirname(target), '.qstamp-backup-'));
const temporary = join(directory, 'snapshot.sqlite');
try {
  const original = new DatabaseSync(source, { readOnly: true });
  try {
    if (!original.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'shield_state' AND type = 'table'").get()) {
      throw new Error('Source is missing the QSTAMP Shield schema');
    }
    await backup(original, temporary);
  } finally {
    original.close();
  }
  const copy = new DatabaseSync(temporary, { readOnly: true });
  try {
    const result = copy.prepare('PRAGMA integrity_check').all();
    if (result.length !== 1 || result[0].integrity_check !== 'ok') throw new Error('Backup integrity check failed');
  } finally {
    copy.close();
  }
  await chmod(temporary, 0o600);
  await link(temporary, target);
  console.log(JSON.stringify({ result: 'ok', integrity: 'verified', destination: target }));
} finally {
  await rm(directory, { recursive: true, force: true });
}
