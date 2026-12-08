import { DatabaseSync } from 'node:sqlite';
import { supplyCapRaw } from './supply.mjs';

const decimals = 6;
const cap = supplyCapRaw(decimals);
export const sandboxSupply = Object.freeze({ decimals, maxSupplyRaw: String(cap) });
const identifier = /^[a-zA-Z0-9_-]{1,64}$/;

export class CommandError extends Error {}

function checkedId(value) {
  if (typeof value !== 'string' || !identifier.test(value)) throw new CommandError('Invalid identifier');
  return value;
}

function checkedResource(value) {
  if (typeof value !== 'string' || value.length > 129) throw new CommandError('Invalid resource identifier');
  const parts = value.split('/');
  if (parts.length !== 2) throw new CommandError('Invalid resource identifier');
  parts.forEach(checkedId);
  return value;
}

function parseAmount(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{0,12}$/.test(value) || BigInt(value) > cap) {
    throw new CommandError('Invalid raw amount');
  }
  return BigInt(value);
}

export function openFinance(path, principals, clock = () => new Date().toISOString()) {
  const roles = new Map(principals.map(({ id, role }) => [checkedId(id), role]));
  const database = new DatabaseSync(path);
  database.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS balances (
      id TEXT PRIMARY KEY, liquid INTEGER NOT NULL CHECK(liquid >= 0), vault INTEGER NOT NULL CHECK(vault >= 0)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS invoices (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount > 0), paid_by TEXT
    ) STRICT;
    CREATE TABLE IF NOT EXISTS listings (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount > 0),
      price INTEGER NOT NULL CHECK(price > 0), state TEXT NOT NULL CHECK(state IN ('open','sold','cancelled'))
    ) STRICT;
    CREATE TABLE IF NOT EXISTS commands (
      actor TEXT NOT NULL, id TEXT NOT NULL, counterparty TEXT, request TEXT NOT NULL, receipt TEXT NOT NULL,
      PRIMARY KEY(actor, id)
    ) STRICT;
  `);
  const balance = database.prepare('SELECT liquid, vault FROM balances WHERE id = ?');
  const writeBalance = database.prepare('INSERT INTO balances VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET liquid = excluded.liquid, vault = excluded.vault');
  const supply = database.prepare("SELECT COALESCE((SELECT SUM(liquid + vault) FROM balances), 0) + COALESCE((SELECT SUM(amount) FROM listings WHERE state = 'open'), 0) AS total");
  const selectInvoice = database.prepare('SELECT * FROM invoices WHERE id = ?');
  const selectListing = database.prepare('SELECT * FROM listings WHERE id = ?');
  const prior = database.prepare('SELECT request, receipt FROM commands WHERE actor = ? AND id = ?');
  const record = database.prepare('INSERT INTO commands VALUES (?, ?, ?, ?, ?)');
  const recent = database.prepare('SELECT receipt FROM commands WHERE actor = ? OR counterparty = ? ORDER BY rowid DESC LIMIT 30');
  const invoices = database.prepare('SELECT * FROM invoices WHERE owner = ? OR paid_by = ? ORDER BY rowid DESC LIMIT 30');
  const listings = database.prepare("SELECT * FROM listings WHERE state = 'open' OR owner = ? ORDER BY rowid DESC LIMIT 30");

  function ownBalance(id) {
    const current = balance.get(id);
    return current ? [BigInt(current.liquid), BigInt(current.vault)] : [0n, 0n];
  }

  function adjust(id, liquidDelta, vaultDelta = 0n) {
    const [liquid, vault] = ownBalance(id);
    const nextLiquid = liquid + liquidDelta;
    const nextVault = vault + vaultDelta;
    if (nextLiquid < 0n || nextVault < 0n) throw new CommandError('Insufficient balance');
    writeBalance.run(id, nextLiquid, nextVault);
  }

  function requirePrincipal(actor) {
    if (!roles.has(actor)) throw new CommandError('Unknown account');
  }

  function transact(actor, command) {
    requirePrincipal(actor);
    const id = checkedId(command?.id);
    const { type } = command;
    const transactionFields = {
      issue: ['recipient', 'amountRaw'], transfer: ['recipient', 'amountRaw'],
      deposit: ['amountRaw'], withdraw: ['amountRaw'], 'create-invoice': ['amountRaw'],
      'pay-invoice': ['invoiceId'], list: ['amountRaw', 'priceRaw'],
      buy: ['listingId'], cancel: ['listingId'],
    };
    if (typeof type !== 'string' || !Object.hasOwn(transactionFields, type)) throw new CommandError('Unknown command');
    const fields = transactionFields[type];
    if (Object.keys(command).some(key => !['id', 'type', ...fields].includes(key))) throw new CommandError('Unexpected command field');
    const inputs = Object.fromEntries(fields.map(key => [
      key, key.endsWith('Raw') ? parseAmount(command[key]).toString() : key === 'recipient' ? checkedId(command[key]) : checkedResource(command[key]),
    ]));
    const request = JSON.stringify({ type, ...inputs });
    const resource = `${actor}/${id}`;
    const amount = inputs.amountRaw ? BigInt(inputs.amountRaw) : 0n;
    let counterparty = null;
    const receipt = { id, actor, type, timestamp: clock(), feeRaw: '0', ...inputs };
    database.exec('BEGIN IMMEDIATE');
    try {
      const previous = prior.get(actor, id);
      if (previous) {
        if (previous.request !== request) throw new CommandError('Command ID already used');
        database.exec('COMMIT');
        return JSON.parse(previous.receipt);
      }
      switch (type) {
        case 'issue':
          if (roles.get(actor) !== 'issuer') throw new CommandError('Issuance requires issuer role');
          requirePrincipal(inputs.recipient);
          if (BigInt(supply.get().total) + amount > cap) throw new CommandError('Supply cap exceeded');
          counterparty = inputs.recipient;
          adjust(counterparty, amount);
          break;
        case 'transfer':
          requirePrincipal(inputs.recipient);
          counterparty = inputs.recipient;
          adjust(actor, -amount);
          adjust(counterparty, amount);
          break;
        case 'deposit':
          adjust(actor, -amount, amount);
          break;
        case 'withdraw':
          adjust(actor, amount, -amount);
          break;
        case 'create-invoice':
          database.prepare('INSERT INTO invoices VALUES (?, ?, ?, NULL)').run(resource, actor, amount);
          receipt.invoiceId = resource;
          break;
        case 'pay-invoice': {
          const invoice = selectInvoice.get(inputs.invoiceId);
          if (!invoice || invoice.paid_by || invoice.owner === actor) throw new CommandError('Invoice cannot be paid');
          counterparty = invoice.owner;
          adjust(actor, -BigInt(invoice.amount));
          adjust(counterparty, BigInt(invoice.amount));
          database.prepare('UPDATE invoices SET paid_by = ? WHERE id = ?').run(actor, inputs.invoiceId);
          receipt.amountRaw = String(invoice.amount);
          break;
        }
        case 'list':
          adjust(actor, -amount);
          database.prepare("INSERT INTO listings VALUES (?, ?, ?, ?, 'open')").run(resource, actor, amount, BigInt(inputs.priceRaw));
          receipt.listingId = resource;
          break;
        case 'buy':
        case 'cancel': {
          const listing = selectListing.get(inputs.listingId);
          const buying = type === 'buy';
          if (!listing || listing.state !== 'open' || buying === (listing.owner === actor)) {
            throw new CommandError('Listing cannot be settled');
          }
          if (buying) {
            counterparty = listing.owner;
            adjust(actor, -BigInt(listing.price));
            adjust(counterparty, BigInt(listing.price));
          }
          adjust(actor, BigInt(listing.amount));
          database.prepare('UPDATE listings SET state = ? WHERE id = ?').run(buying ? 'sold' : 'cancelled', inputs.listingId);
          receipt.amountRaw = String(listing.amount);
          receipt.priceRaw = String(listing.price);
          break;
        }
      }
      record.run(actor, id, counterparty, request, JSON.stringify(receipt));
      database.exec('COMMIT');
      return receipt;
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
  }

  function snapshot(actor) {
    requirePrincipal(actor);
    database.exec('BEGIN');
    try {
      const [liquid, vault] = ownBalance(actor);
      const result = {
        ...sandboxSupply, totalSupplyRaw: String(supply.get().total),
        accounts: [{ id: actor, balanceRaw: String(liquid) }], vaultRaw: String(vault),
        events: recent.all(actor, actor).map(row => JSON.parse(row.receipt)),
        invoices: invoices.all(actor, actor).map(row => ({
          id: row.id, owner: row.owner, amountRaw: String(row.amount), paidBy: row.paid_by,
        })),
        listings: listings.all(actor).map(row => ({
          id: row.id, owner: row.owner, amountRaw: String(row.amount), priceRaw: String(row.price), state: row.state,
        })),
      };
      database.exec('COMMIT');
      return result;
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
  }

  return { transact, snapshot, close: () => database.close() };
}
