import { DatabaseSync } from 'node:sqlite';
import { CommandError } from './finance.mjs';

const identifier = /^[a-zA-Z0-9_-]{1,64}$/;
const assetIdentifier = /^[a-z0-9][a-z0-9-]{0,47}$/;
const ticker = /^[A-Z][A-Z0-9]{1,11}$/;
const maximumSqlInteger = 9_223_372_036_854_775_807n;
const commandFields = {
  'create-asset': ['assetId', 'symbol', 'name', 'decimals', 'maxSupplyRaw', 'mintAuthority'],
  'mint-asset': ['assetId', 'recipient', 'amountRaw'],
  'freeze-asset': ['assetId'],
};

export class FactoryError extends CommandError {}

function requireIdentifier(value, pattern = identifier) {
  if (typeof value !== 'string' || !pattern.test(value)) throw new FactoryError('Invalid factory identifier');
  return value;
}

function parseRaw(value) {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,18}$/.test(value) || BigInt(value) > maximumSqlInteger) {
    throw new FactoryError('Invalid factory raw amount');
  }
  return BigInt(value);
}

function parseCommand(command) {
  const id = requireIdentifier(command?.id);
  const { type } = command;
  if (typeof type !== 'string' || !Object.hasOwn(commandFields, type)) throw new FactoryError('Unknown factory command');
  if (Object.keys(command).some((key) => key !== 'id' && key !== 'type' && !commandFields[type].includes(key))) {
    throw new FactoryError('Unexpected factory command field');
  }

  const assetId = requireIdentifier(command.assetId, assetIdentifier);
  if (assetId === 'qstamp') throw new FactoryError('QSTAMP is reserved');
  if (type === 'mint-asset') {
    const recipient = requireIdentifier(command.recipient);
    const amountRaw = parseRaw(command.amountRaw).toString();
    return { id, type, assetId, recipient, amountRaw };
  }
  if (type === 'freeze-asset') return { id, type, assetId };

  const symbol = requireIdentifier(command.symbol, ticker);
  if (symbol === 'QSTAMP') throw new FactoryError('QSTAMP is reserved');
  const { name, decimals } = command;
  if (typeof name !== 'string' || name.length === 0 || name.length > 80 || name.trim() !== name ||
      /[\p{Cc}\p{Cf}]/u.test(name)) throw new FactoryError('Invalid asset name');
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 9) throw new FactoryError('Invalid asset decimals');
  const maxSupplyRaw = parseRaw(command.maxSupplyRaw).toString();
  const mintAuthority = requireIdentifier(command.mintAuthority);
  return { id, type, assetId, symbol, name, decimals, maxSupplyRaw, mintAuthority };
}

export function openAssetFactory(path, principals, clock = () => new Date().toISOString()) {
  const roles = new Map(principals.map(({ id, role }) => [requireIdentifier(id), role]));
  if (roles.size !== principals.length) throw new FactoryError('Duplicate factory principal');
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS factory_assets (
      id TEXT PRIMARY KEY,
      symbol TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      decimals INTEGER NOT NULL CHECK(decimals BETWEEN 0 AND 9),
      max_supply INTEGER NOT NULL CHECK(max_supply > 0),
      minted INTEGER NOT NULL DEFAULT 0 CHECK(minted BETWEEN 0 AND max_supply),
      creator TEXT NOT NULL,
      mint_authority TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'active' CHECK(state IN ('active', 'frozen'))
    ) STRICT;
    CREATE TABLE IF NOT EXISTS factory_balances (
      asset_id TEXT NOT NULL REFERENCES factory_assets(id),
      owner TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK(amount > 0),
      PRIMARY KEY(asset_id, owner)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS factory_commands (
      actor TEXT NOT NULL,
      id TEXT NOT NULL,
      counterparty TEXT,
      request TEXT NOT NULL,
      receipt TEXT NOT NULL,
      PRIMARY KEY(actor, id)
    ) STRICT;
    CREATE TRIGGER IF NOT EXISTS factory_terms_immutable
      BEFORE UPDATE OF id, symbol, name, decimals, max_supply, creator, mint_authority ON factory_assets
      BEGIN SELECT RAISE(ABORT, 'Factory asset terms are immutable'); END;
    CREATE TRIGGER IF NOT EXISTS factory_freeze_permanent
      BEFORE UPDATE ON factory_assets
      WHEN OLD.state = 'frozen'
      BEGIN SELECT RAISE(ABORT, 'Factory asset frozen'); END;
  `);
  const asset = db.prepare('SELECT creator, mint_authority, state FROM factory_assets WHERE id = ?');
  const duplicate = db.prepare('SELECT 1 FROM factory_assets WHERE id = ? OR symbol = ?');
  const create = db.prepare(`
    INSERT INTO factory_assets(id, symbol, name, decimals, max_supply, creator, mint_authority)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const mint = db.prepare(`
    UPDATE factory_assets SET minted = minted + ?
    WHERE id = ? AND state = 'active' AND ? <= max_supply - minted
    RETURNING CAST(minted AS TEXT) AS mintedRaw
  `);
  const credit = db.prepare(`
    INSERT INTO factory_balances VALUES (?, ?, ?)
    ON CONFLICT(asset_id, owner) DO UPDATE SET amount = amount + excluded.amount
  `);
  const freeze = db.prepare("UPDATE factory_assets SET state = 'frozen' WHERE id = ?");
  const prior = db.prepare('SELECT request, receipt FROM factory_commands WHERE actor = ? AND id = ?');
  const record = db.prepare('INSERT INTO factory_commands VALUES (?, ?, ?, ?, ?)');
  const assets = db.prepare(`
    SELECT a.id, a.symbol, a.name, a.decimals, CAST(a.max_supply AS TEXT) AS maxSupplyRaw,
      CAST(a.minted AS TEXT) AS mintedRaw, a.creator, a.mint_authority AS mintAuthority, a.state,
      CAST(COALESCE(b.amount, 0) AS TEXT) AS balanceRaw
    FROM factory_assets a LEFT JOIN factory_balances b ON b.asset_id = a.id AND b.owner = ?
    ORDER BY a.rowid DESC LIMIT 50
  `);
  const events = db.prepare(`
    SELECT receipt FROM factory_commands WHERE actor = ? OR counterparty = ? ORDER BY rowid DESC LIMIT 30
  `);

  function requirePrincipal(actor) {
    if (!roles.has(actor)) throw new FactoryError('Unknown factory account');
  }

  function transact(actor, requestBody) {
    requirePrincipal(actor);
    const command = parseCommand(requestBody);
    const { id, type, assetId } = command;
    const request = JSON.stringify(command);
    db.exec('BEGIN IMMEDIATE');
    try {
      const previous = prior.get(actor, id);
      if (previous) {
        if (previous.request !== request) throw new FactoryError('Factory command ID already used');
        db.exec('COMMIT');
        return JSON.parse(previous.receipt);
      }

      const receipt = { ...command, actor, timestamp: clock(), environment: 'sandbox' };
      let counterparty = null;
      if (type === 'create-asset') {
        if (roles.get(actor) !== 'issuer') throw new FactoryError('Asset creation requires issuer role');
        requirePrincipal(command.mintAuthority);
        if (duplicate.get(assetId, command.symbol)) throw new FactoryError('Asset ID or symbol already registered');
        create.run(assetId, command.symbol, command.name, command.decimals, BigInt(command.maxSupplyRaw), actor, command.mintAuthority);
        counterparty = command.mintAuthority;
      } else {
        const existing = asset.get(assetId);
        if (!existing) throw new FactoryError('Asset not found');
        if (type === 'mint-asset') {
          if (existing.mint_authority !== actor) throw new FactoryError('Asset mint authority required');
          if (existing.state === 'frozen') throw new FactoryError('Asset is frozen');
          requirePrincipal(command.recipient);
          const amount = BigInt(command.amountRaw);
          const updated = mint.get(amount, assetId, amount);
          if (!updated) throw new FactoryError('Asset supply cap exceeded');
          credit.run(assetId, command.recipient, amount);
          receipt.mintedRaw = updated.mintedRaw;
          counterparty = command.recipient;
        } else {
          if (existing.creator !== actor || roles.get(actor) !== 'issuer') {
            throw new FactoryError('Asset creator with issuer role required');
          }
          if (existing.state === 'frozen') throw new FactoryError('Asset is frozen');
          freeze.run(assetId);
          counterparty = existing.mint_authority;
        }
      }
      record.run(actor, id, counterparty, request, JSON.stringify(receipt));
      db.exec('COMMIT');
      return receipt;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function snapshot(actor) {
    requirePrincipal(actor);
    db.exec('BEGIN');
    try {
      const result = {
        environment: 'sandbox',
        assets: assets.all(actor).map((entry) => ({ ...entry })),
        events: events.all(actor, actor).map((entry) => JSON.parse(entry.receipt)),
      };
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  return { transact, snapshot, close: () => db.close() };
}
