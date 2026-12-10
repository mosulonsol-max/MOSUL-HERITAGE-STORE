import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openFinance } from '../src/finance.mjs';
import { ledgerFingerprint, solveSandboxLedger } from '../src/problem-solving-engine.mjs';

const directory = await mkdtemp(join(tmpdir(), 'qstamp-solver-check-'));
const observedAt = new Date().toISOString();
const issuer = 'recovery-issuer';
const primary = join(directory, 'lost.sqlite');
const snapshot = join(directory, 'snapshot.sqlite');
const reference = join(directory, 'reference.sqlite');
const events = ['42', '17'].map((amountRaw, i) => ({ id: 'issue-' + i, amountRaw, recordedAt: observedAt }));

function seed(path, entries) {
  const db = openFinance(path, [{ id: issuer, role: 'issuer' }], () => observedAt);
  try {
    for (const {id, amountRaw} of entries) db.transact(issuer, { id, amountRaw, type: 'issue', recipient: issuer });
    return ledgerFingerprint(db.snapshot(issuer));
  } finally {
    db.close();
  }
}

try {
  const checkpoint = seed(reference, events);
  const db = new DatabaseSync(reference, { readOnly: true });
  let historyCheckpoint;
  try {
    historyCheckpoint = ledgerFingerprint(db.prepare('SELECT actor,id,counterparty,request,receipt FROM commands ORDER BY rowid').all());
  } finally {
    db.close();
  }
  await rm(reference);
  const input = { primary, snapshot, events, checkpoint, historyCheckpoint };
  const cases = [];
  async function compare(name, request, expected) {
    const fixed = await solveSandboxLedger({ ...request, fixed: true });
    const engine = await solveSandboxLedger(request);
    assert.equal(engine.selected, expected);
    cases.push({ name, engine, fixed });
  }
  await compare('primary and backup absent, journal available', input, 'event-replay');
  await writeFile(primary, 'corrupt non-SQLite data');
  seed(snapshot, events);
  await compare('corrupt primary, verified snapshot available', input, 'snapshot-copy');
  await rm(snapshot);
  seed(snapshot, events.slice(0, 1));
  await compare('corrupt primary plus stale but intact snapshot', input, 'event-replay');
  const altered = [{ ...events[0], amountRaw: '41' }, events[1]];
  await compare('corrupt primary, stale snapshot and modified event history', { ...input, events: altered }, null);
  assert.equal(cases.filter(item => item.engine.selected).length, 3);
  assert.equal(cases.filter(item => item.fixed.selected).length, 1);
  console.log(JSON.stringify({ observedAt, node: process.version, cases,
    recovered: { engine: 3, fixedSnapshotOnly: 1 },
    falseAccepts: { engine: 0, fixedSnapshotOnly: 0 } }, null, 2));
} finally {
  await rm(directory, { recursive: true, force: true });
}
