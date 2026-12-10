import { createHash } from 'node:crypto';
import { lstat, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { DatabaseSync, backup } from 'node:sqlite';
import { openFinance } from './finance.mjs';

const issuer = 'recovery-issuer';
const principals = [{ id: issuer, role: 'issuer' }];
const maxBytes = 16 * 1024 * 1024;
const maxEvents = 10_000;
export const ledgerFingerprint = snapshot => createHash('sha256')
  .update(JSON.stringify(snapshot)).digest('hex');

async function inspect(path) {
  try {
    const file = await lstat(path);
    if (!file.isFile() || file.size > maxBytes) return 'unsupported-file';
  } catch (error) {
    if (error.code === 'ENOENT') return 'missing';
    throw error;
  }
  let db;
  try {
    db = new DatabaseSync(path, { readOnly: true });
    return db.prepare('PRAGMA integrity_check(1)').get().integrity_check === 'ok' ? 'intact' : 'corrupt';
  } catch {
    return 'unreadable';
  } finally {
    db?.close();
  }
}

function replay(path, events) {
  if (!Array.isArray(events) || !events.length || events.length > maxEvents) throw Error('Invalid journal length');
  let timestamp;
  const finance = openFinance(path, principals, () => timestamp);
  try {
    const ids = new Set();
    for (const { id, amountRaw, recordedAt } of events) {
      if (ids.has(id) || typeof recordedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(recordedAt) ||
          !Number.isFinite(Date.parse(recordedAt)) || (timestamp && recordedAt < timestamp)) throw Error('Invalid journal ordering');
      ids.add(id);
      timestamp = recordedAt;
      finance.transact(issuer, { type: 'issue', id, recipient: issuer, amountRaw });
    }
  } finally {
    finance.close();
  }
}

async function verify(path, expected) {
  if (await inspect(path) !== 'intact') throw Error('SQLite integrity check failed');
  const finance = openFinance(path, principals);
  try {
    const actual = ledgerFingerprint(finance.snapshot(issuer));
    if (actual !== expected) throw Error('Ledger checkpoint mismatch');
    // The HTTP snapshot truncates history. Verify the complete command journal too.
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      const history = db.prepare('SELECT actor,id,counterparty,request,receipt FROM commands ORDER BY rowid LIMIT ?').all(maxEvents + 1);
      if (history.length > maxEvents) throw Error('Journal exceeds evaluation budget');
      return ledgerFingerprint(history);
    } finally {
      db.close();
    }
  } finally {
    finance.close();
  }
}

export async function solveSandboxLedger({ primary, snapshot, events, checkpoint, historyCheckpoint, fixed = false }) {
  if (![checkpoint, historyCheckpoint].every(value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value))) {
    throw Error('Independent trusted ledger and history checkpoints are required');
  }
  const primaryState = await inspect(primary);
  const sandbox = await mkdtemp(join(tmpdir(), 'qstamp-solver-'));
  const candidates = [
    ['primary-copy', primary],
    ['snapshot-copy', snapshot],
    ['event-replay', null],
  ];
  const attempts = [];
  try {
    for (const [strategy, source] of (fixed ? [candidates[1]] : candidates)) {
      const started = performance.now();
      const target = join(sandbox, strategy + '.sqlite');
      let accepted = false;
      let reason;
      try {
        if (strategy === 'event-replay') replay(target, events);
        else {
          const state = await inspect(source);
          if (state !== 'intact') throw Error('Source ' + state);
          const db = new DatabaseSync(source, { readOnly: true });
          try { await backup(db, target); }
          finally { db.close(); }
        }
        if (await verify(target, checkpoint) !== historyCheckpoint) throw Error('Journal checkpoint mismatch');
        accepted = true;
      } catch (error) {
        reason = error instanceof Error && ['Invalid journal length', 'Invalid journal ordering', 'SQLite integrity check failed',
          'Ledger checkpoint mismatch', 'Journal checkpoint mismatch', 'Journal exceeds evaluation budget',
          'Source missing', 'Source corrupt', 'Source unreadable', 'Source unsupported-file'].includes(error.message)
          ? error.message : 'Candidate failed validation';
      } finally {
        await Promise.all(['', '-shm', '-wal'].map(suffix => rm(target + suffix, { force: true })));
      }
      attempts.push({ strategy, accepted, ...(reason && { reason }), elapsedMs: Number((performance.now() - started).toFixed(3)) });
    }
    return { scope: 'isolated sandbox issuance ledger', primaryState, selected: attempts.find(item => item.accepted)?.strategy ?? null,
      attempts, committedToProduction: false };
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
}
