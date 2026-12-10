import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { openFinance } from '../src/finance.mjs';

const principals = [{ id: 'issuer', role: 'issuer' }];
const command = { type: 'issue', id: 'crash-issue', recipient: 'issuer', amountRaw: '42' };

if (process.argv[2] === '--worker' && process.send) {
  const finance = openFinance(process.argv[3], principals);
  const receipt = finance.transact('issuer', command);
  // Keep the committed connection open until the parent kills this process.
  process.on('message', () => {});
  process.send(receipt);
} else {
  const directory = await mkdtemp(join(tmpdir(), 'qstamp-crash-'));
  const path = join(directory, 'ledger.sqlite');
  const child = fork(fileURLToPath(import.meta.url), ['--worker', path]);
  const exited = once(child, 'exit');
  try {
    const receipt = await Promise.race([
      once(child, 'message').then(([message]) => message),
      exited.then(() => { throw new Error('Worker exited before commit acknowledgement'); }),
      delay(10_000, null, { ref: false }).then(() => { throw new Error('Commit acknowledgement timeout'); }),
    ]);
    assert.equal(child.kill('SIGKILL'), true);
    const [, signal] = await exited;
    assert.equal(signal, 'SIGKILL');

    const start = performance.now();
    const finance = openFinance(path, principals);
    try {
      assert.deepEqual(finance.transact('issuer', command), receipt);
      const snapshot = finance.snapshot('issuer');
      assert.equal(snapshot.totalSupplyRaw, '42');
      assert.equal(snapshot.accounts[0].balanceRaw, '42');
      assert.equal(snapshot.events.length, 1);
      console.log(JSON.stringify({ observedAt: new Date().toISOString(), node: process.version,
        scope: 'local SQLite WAL, abrupt process termination after commit acknowledgement',
        signal, replayed: 1, duplicateEffects: 0, supplyRaw: snapshot.totalSupplyRaw,
        balanceRaw: snapshot.accounts[0].balanceRaw, events: snapshot.events.length,
        reopenAndVerifyMs: Number((performance.now() - start).toFixed(3)) }, null, 2));
    } finally {
      finance.close();
    }
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    try { await exited; }
    finally { await rm(directory, { recursive: true, force: true }); }
  }
}
