import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openFinance } from '../src/finance.mjs';

const principals = [{ id: 'owner', role: 'issuer' }, { id: 'buyer', role: 'member' }, { id: 'guest', role: 'member' }];
const issue = (recipient, amountRaw, id = 'issue') => ({ id, type: 'issue', recipient, amountRaw });

test('issuance is authorized, capped exactly and replay safe', t => {
  const ledger = openFinance(':memory:', principals);
  t.after(ledger.close);
  const command = issue('buyer', '1000000000000');
  assert.throws(() => ledger.transact('buyer', command), /issuer/);
  const receipt = ledger.transact('owner', command);
  assert.deepEqual(ledger.transact('owner', command), receipt);
  assert.throws(() => ledger.transact('owner', issue('buyer', '1')), /already used/);
  assert.throws(() => ledger.transact('owner', issue('buyer', '1', 'overflow')), /Supply cap/);
  assert.throws(() => ledger.transact('owner', issue('buyer', '1.01')), /Invalid raw/);
  assert.throws(() => ledger.transact('owner', { ...command, type: ['issue'] }), /Unknown command/);
  assert.equal(ledger.snapshot('buyer').totalSupplyRaw, '1000000000000');
  assert.equal(ledger.snapshot('buyer').events.length, 1);
  assert.deepEqual(ledger.snapshot('guest').events, []);
});

test('vault reserves, listings and invoices preserve supply and reject invalid settlement', t => {
  const ledger = openFinance(':memory:', principals);
  t.after(ledger.close);
  const cmd = (actor, type, id, fields = {}) => ledger.transact(actor, { type, id, ...fields });
  ledger.transact('owner', issue('owner', '100'));
  ledger.transact('owner', issue('buyer', '200', 'other'));
  cmd('owner', 'deposit', 'reserve', { amountRaw: '50' });
  assert.throws(() => cmd('owner', 'withdraw', 'too-much', { amountRaw: '51' }), /Insufficient/);
  const { listingId } = cmd('owner', 'list', 'asset', { amountRaw: '20', priceRaw: '70' });
  assert.throws(() => cmd('guest', 'buy', 'broke', { listingId }), /Insufficient/);
  assert.throws(() => cmd('buyer', 'cancel', 'unauthorized', { listingId }), /cannot be settled/);
  cmd('buyer', 'buy', 'taker', { listingId });
  assert.throws(() => cmd('buyer', 'buy', 'repeat', { listingId }), /cannot be settled/);
  const { invoiceId } = cmd('owner', 'create-invoice', 'invoice', { amountRaw: '40' });
  cmd('buyer', 'pay-invoice', 'payer', { invoiceId });
  assert.throws(() => cmd('buyer', 'pay-invoice', 'duplicate-pay', { invoiceId }), /cannot be paid/);
  cmd('owner', 'withdraw', 'withdrawal', { amountRaw: '10' });
  const second = cmd('owner', 'list', 'second', { amountRaw: '15', priceRaw: '20' });
  cmd('owner', 'cancel', 'cancel-second', { listingId: second.listingId });
  const view = ledger.snapshot('owner');
  assert.equal(view.totalSupplyRaw, '300');
  assert.equal(view.vaultRaw, '40');
  assert.equal(view.accounts[0].balanceRaw, '150');
  assert.equal(ledger.snapshot('buyer').accounts[0].balanceRaw, '110');
});

test('database survives process-style reopen with its balance and command history', t => {
  const dir = mkdtempSync(join(tmpdir(), 'qstamp-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'test.sqlite');
  const first = openFinance(path, principals);
  const command = issue('buyer', '99');
  const receipt = first.transact('owner', command);
  first.close();
  const second = openFinance(path, principals);
  t.after(second.close);
  assert.deepEqual(second.transact('owner', command), receipt);
  assert.equal(second.snapshot('buyer').accounts[0].balanceRaw, '99');
});

test('independent database connections cannot concurrently exceed the emission cap', async t => {
  const { Worker } = await import('node:worker_threads');
  const dir = mkdtempSync(join(tmpdir(), 'qstamp-concurrent-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'test.sqlite');
  openFinance(path, principals).close();
  const moduleUrl = new URL('../src/finance.mjs', import.meta.url).href;
  const lock = new SharedArrayBuffer(4);
  const gate = new Int32Array(lock);
  const workerSource = `
    const { workerData, parentPort } = require('node:worker_threads');
    (async () => {
      const { openFinance, CommandError } = await import(workerData.moduleUrl);
      const ledger = openFinance(workerData.path, workerData.principals);
      const gate = new Int32Array(workerData.lock);
      parentPort.postMessage({ ready: true });
      Atomics.wait(gate, 0, 0, 5000);
      try {
        ledger.transact('owner', { id: workerData.id, type: 'issue', recipient: 'buyer', amountRaw: '600000000000' });
        parentPort.postMessage({ ok: true });
      } catch (error) {
        if (!(error instanceof CommandError)) throw error;
        parentPort.postMessage({ error: error.message });
      } finally {
        ledger.close();
      }
    })().catch(error => { throw error; });
  `;
  const workers = ['a', 'b'].map(id => new Worker(workerSource, {
    eval: true, workerData: { moduleUrl, path, principals, id, lock },
  }));
  t.after(() => Promise.all(workers.map(worker => worker.terminate())));
  let ready = 0;
  const results = await Promise.all(workers.map(worker => new Promise((resolve, reject) => {
    worker.on('error', reject);
    worker.on('message', result => {
      if (!result.ready) return resolve(result);
      ready += 1;
      if (ready === workers.length) {
        Atomics.store(gate, 0, 1);
        Atomics.notify(gate, 0);
      }
    });
  })));
  assert.equal(results.filter(result => result.ok).length, 1);
  assert.equal(results.filter(result => result.error === 'Supply cap exceeded').length, 1);
  const ledger = openFinance(path, principals);
  t.after(ledger.close);
  assert.equal(ledger.snapshot('buyer').totalSupplyRaw, '600000000000');
});

test('SQLite backup restores ledger balances, reserves and idempotency receipts', async t => {
  const { DatabaseSync, backup } = await import('node:sqlite');
  const dir = mkdtempSync(join(tmpdir(), 'qstamp-backup-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const original = join(dir, 'original.sqlite');
  const archive = join(dir, 'archive.sqlite');
  const ledger = openFinance(original, principals);
  const issued = ledger.transact('owner', issue('buyer', '99'));
  ledger.transact('buyer', { id: 'reserve', type: 'deposit', amountRaw: '50' });
  const snapshot = ledger.snapshot('buyer');
  const source = new DatabaseSync(original, { readOnly: true });
  try {
    await backup(source, archive);
  } finally {
    source.close();
    ledger.close();
  }
  rmSync(original);
  const restored = openFinance(archive, principals);
  try {
    assert.deepEqual(restored.snapshot('buyer'), snapshot);
    assert.deepEqual(restored.transact('owner', issue('buyer', '99')), issued);
  } finally {
    restored.close();
  }
});
