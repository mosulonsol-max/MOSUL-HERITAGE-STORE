import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { Worker } from 'node:worker_threads';
import { FactoryError, openAssetFactory } from '../src/factory.mjs';

const principals = [
  { id: 'issuer', role: 'issuer' },
  { id: 'other-issuer', role: 'issuer' },
  { id: 'mint-authority', role: 'member' },
  { id: 'holder', role: 'member' },
  { id: 'viewer', role: 'member' },
];
const create = (overrides = {}) => ({
  id: 'create', type: 'create-asset', assetId: 'certificates', symbol: 'CERT',
  name: 'Sandbox Certificates', decimals: 2, maxSupplyRaw: '10000',
  mintAuthority: 'mint-authority', ...overrides,
});
const mint = (overrides = {}) => ({
  id: 'mint', type: 'mint-asset', assetId: 'certificates', recipient: 'holder',
  amountRaw: '6000', ...overrides,
});
const freeze = { id: 'freeze', type: 'freeze-asset', assetId: 'certificates' };

test('asset registration enforces roles, reserved identity, immutable terms and unique symbols', t => {
  const registry = openAssetFactory(':memory:', principals);
  t.after(registry.close);
  assert.throws(() => registry.transact('holder', create()), /issuer role/);
  assert.throws(() => registry.transact('issuer', create({ mintAuthority: 'unknown' })), /Unknown factory account/);
  assert.throws(() => registry.transact('issuer', create({ assetId: 'qstamp' })), /reserved/);
  assert.throws(() => registry.transact('issuer', create({ symbol: 'QSTAMP' })), /reserved/);
  assert.throws(() => registry.transact('issuer', create({ decimals: 10 })), /decimals/);
  const receipt = registry.transact('issuer', create());
  assert.equal(receipt.environment, 'sandbox');
  assert.deepEqual(registry.transact('issuer', create()), receipt);
  assert.throws(() => registry.transact('issuer', create({ name: 'Changed terms' })), /ID already used/);
  assert.throws(() => registry.transact('issuer', create({ id: 'other', assetId: 'other' })), /already registered/);
  assert.throws(() => registry.transact('issuer', create({ id: 'other', symbol: 'OTHER' })), /already registered/);
  assert.throws(() => registry.transact('issuer', { ...create(), type: 'edit-asset' }), /Unknown factory command/);
  assert.equal(registry.snapshot('viewer').assets[0].mintedRaw, '0');
});

test('issuance checks mint authority and conserves exact per-asset balances', t => {
  const registry = openAssetFactory(':memory:', principals);
  t.after(registry.close);
  registry.transact('issuer', create({ maxSupplyRaw: '9223372036854775807' }));
  assert.throws(() => registry.transact('issuer', mint()), /mint authority/);
  assert.throws(() => registry.transact('mint-authority', mint({ recipient: 'unknown' })), /Unknown factory account/);
  assert.throws(() => registry.transact('mint-authority', mint({ amountRaw: '6.5' })), /raw amount/);
  assert.throws(() => registry.transact('mint-authority', mint({ amountRaw: '9223372036854775808' })), /raw amount/);
  const maximum = mint({ amountRaw: '9223372036854775807' });
  const receipt = registry.transact('mint-authority', maximum);
  assert.deepEqual(registry.transact('mint-authority', maximum), receipt);
  assert.throws(() => registry.transact('mint-authority', mint()), /ID already used/);
  assert.throws(() => registry.transact('mint-authority', mint({ id: 'overflow', amountRaw: '1' })), /cap exceeded/);
  const holder = registry.snapshot('holder');
  assert.equal(holder.assets[0].mintedRaw, maximum.amountRaw);
  assert.equal(holder.assets[0].balanceRaw, maximum.amountRaw);
  assert.equal(holder.events.length, 1);
  assert.equal(registry.snapshot('viewer').assets[0].balanceRaw, '0');
  assert.equal(registry.snapshot('viewer').events.length, 0);
});

test('freeze is permanent and retries of settled mint receipts are safe', t => {
  const registry = openAssetFactory(':memory:', principals);
  t.after(registry.close);
  registry.transact('issuer', create());
  const receipt = registry.transact('mint-authority', mint());
  assert.throws(() => registry.transact('mint-authority', freeze), /creator/);
  assert.throws(() => registry.transact('other-issuer', freeze), /creator/);
  const frozen = registry.transact('issuer', freeze);
  assert.deepEqual(registry.transact('issuer', freeze), frozen);
  assert.throws(() => registry.transact('issuer', { ...freeze, id: 'repeat-freeze' }), /frozen/);
  assert.throws(() => registry.transact('mint-authority', mint({ id: 'new' })), /frozen/);
  assert.deepEqual(registry.transact('mint-authority', mint()), receipt);
  assert.equal(registry.snapshot('holder').assets[0].state, 'frozen');
});

test('factory state persists across connections and database constraints protect asset terms', t => {
  const directory = mkdtempSync(join(tmpdir(), 'qstamp-factory-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'factory.sqlite');
  const writer = openAssetFactory(path, principals);
  writer.transact('issuer', create());
  const receipt = writer.transact('mint-authority', mint());
  writer.close();

  const database = new DatabaseSync(path);
  t.after(() => database.close());
  assert.throws(() => database.exec("UPDATE factory_assets SET max_supply = 20000 WHERE id = 'certificates'"), /immutable/);
  const reopened = openAssetFactory(path, principals);
  t.after(reopened.close);
  assert.deepEqual(reopened.transact('mint-authority', mint()), receipt);
  assert.equal(reopened.snapshot('holder').assets[0].balanceRaw, '6000');
  reopened.transact('issuer', freeze);
  assert.throws(() => database.exec("UPDATE factory_assets SET state = 'active' WHERE id = 'certificates'"), /frozen/);
});

test('concurrent issuers on the same asset cannot exceed its cap', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'qstamp-factory-race-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'factory.sqlite');
  const registry = openAssetFactory(path, principals);
  t.after(registry.close);
  registry.transact('issuer', create());
  const moduleUrl = new URL('../src/factory.mjs', import.meta.url).href;
  const lock = new SharedArrayBuffer(4);
  const gate = new Int32Array(lock);
  const workerSource = `
    const { workerData, parentPort } = require('node:worker_threads');
    (async () => {
      const { openAssetFactory, FactoryError } = await import(workerData.moduleUrl);
      const store = openAssetFactory(workerData.path, workerData.principals);
      parentPort.postMessage({ ready: true });
      Atomics.wait(new Int32Array(workerData.lock), 0, 0, 5000);
      try {
        store.transact('mint-authority', workerData.command);
        parentPort.postMessage({ success: true });
      } catch (error) {
        if (!(error instanceof FactoryError)) throw error;
        parentPort.postMessage({ error: error.message });
      } finally {
        store.close();
      }
    })().catch(error => { throw error; });
  `;
  const workers = ['one', 'two'].map(id => new Worker(workerSource, {
    eval: true, workerData: { moduleUrl, path, principals, lock, command: mint({ id }) },
  }));
  t.after(() => Promise.all(workers.map(worker => worker.terminate())));
  let ready = 0;
  const outcomes = await Promise.all(workers.map(worker => new Promise((resolve, reject) => {
    worker.once('error', reject);
    worker.once('exit', () => reject(new Error('Factory worker exited before returning its outcome')));
    worker.on('message', message => {
      if (message.ready) {
        ready++;
        if (ready === workers.length) {
          Atomics.store(gate, 0, 1);
          Atomics.notify(gate, 0);
        }
      } else {
        resolve(message);
      }
    });
  })));
  assert.equal(outcomes.filter(outcome => outcome.success).length, 1);
  assert.equal(outcomes.filter(outcome => outcome.error === 'Asset supply cap exceeded').length, 1);
  const { assets, events } = registry.snapshot('holder');
  assert.equal(assets[0].mintedRaw, '6000');
  assert.equal(assets[0].balanceRaw, '6000');
  assert.equal(events.length, 1);
});

test('schema rejects invalid command fields and duplicate account configuration', t => {
  assert.throws(() => openAssetFactory(':memory:', [principals[0], principals[0]]), FactoryError);
  const registry = openAssetFactory(':memory:', principals);
  t.after(registry.close);
  assert.throws(() => registry.snapshot('unknown'), FactoryError);
  assert.throws(() => registry.transact('issuer', create({ network: 'mainnet' })), FactoryError);
  assert.throws(() => registry.transact('issuer', create({ maxSupplyRaw: '1e6' })), FactoryError);
  assert.throws(() => registry.transact('issuer', create({ maxSupplyRaw: '001' })), FactoryError);
});
