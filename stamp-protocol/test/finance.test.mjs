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
