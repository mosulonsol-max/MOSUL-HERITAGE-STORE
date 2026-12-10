import { randomUUID } from 'node:crypto';
import { CommandError } from './finance.mjs';

const identifier = /^[a-zA-Z0-9_-]{1,64}$/;
const address = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const signaturePattern = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
const raw = /^[1-9]\d{0,12}$/;
const tokenProgram = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
function fail(message) { throw new CommandError(message); }

export function openDevnetRefunds(db, clock, readFinalized, verifyTransfer) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS qstamp_devnet_refunds (
      reference TEXT PRIMARY KEY, invoice TEXT NOT NULL, owner TEXT NOT NULL, request_id TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK(amount>0), destination TEXT NOT NULL, created INTEGER NOT NULL,
      signature TEXT UNIQUE, UNIQUE(invoice, request_id)
    ) STRICT;
  `);
  const invoice = db.prepare('SELECT * FROM qstamp_devnet_invoices WHERE owner=? AND reference=?');
  const previous = db.prepare('SELECT * FROM qstamp_devnet_refunds WHERE invoice=? AND request_id=?');
  const refund = db.prepare('SELECT * FROM qstamp_devnet_refunds WHERE owner=? AND reference=?');
  const sum = db.prepare('SELECT COALESCE(SUM(amount),0) AS total FROM qstamp_devnet_refunds WHERE invoice=?');
  const list = db.prepare('SELECT * FROM qstamp_devnet_refunds WHERE owner=? AND invoice=? ORDER BY rowid DESC LIMIT 100');
  const add = db.prepare('INSERT INTO qstamp_devnet_refunds VALUES (?,?,?,?,?,?,?,NULL)');
  const settle = db.prepare('UPDATE OR IGNORE qstamp_devnet_refunds SET signature=? WHERE reference=? AND signature IS NULL');
  const view = ({ owner, request_id, amount, ...row }) => ({
    ...row, amount: String(amount), state: row.signature ? 'refunded' : 'awaiting-transfer',
  });
  return async (owner, command) => {
    const { type, reference } = command;
    if (typeof reference !== 'string') fail('Invalid reference');
    if (type === 'list-refunds') {
      if (!invoice.get(owner, reference)) fail('Invoice not found');
      return { refunds: list.all(owner,reference).map(view) };
    }
    if (type === 'request-refund') {
      const { requestId, amount, destination } = command;
      if (typeof requestId !== 'string' || !identifier.test(requestId) ||
          typeof amount !== 'string' || !raw.test(amount) ||
          typeof destination !== 'string' || !address.test(destination)) fail('Invalid refund request');
      db.exec('BEGIN IMMEDIATE');
      try {
        const original = invoice.get(owner, reference);
        if (!original?.tx_signature || destination === original.destination) fail('Invalid refund destination or unpaid invoice');
        const prior = previous.get(reference, requestId);
        if (prior && (String(prior.amount) !== amount || prior.destination !== destination)) fail('Refund ID already used');
        if (!prior) {
          if (BigInt(sum.get(reference).total) + BigInt(amount) > BigInt(original.amount)) fail('Refund exceeds payment');
          add.run('qstamp-refund:' + randomUUID(), reference, owner, requestId, BigInt(amount), destination,
            Math.floor(clock()/1000));
        }
        const result = view(previous.get(reference,requestId));
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }
    if (type !== 'verify-refund') fail('Unknown refund command');
    const signature = command.signature;
    const row = refund.get(owner,reference);
    if (!row || typeof signature !== 'string' || !signaturePattern.test(signature)) fail('Invalid refund proof');
    if (row.signature === signature) return view(row);
    if (row.signature) fail('Refund already verified');
    const original = invoice.get(owner,row.invoice);
    const tx = await readFinalized(signature);
    const message = tx?.transaction?.message;
    const instructions = message?.instructions;
    const keys = message?.accountKeys;
    if (!Array.isArray(instructions) || !Array.isArray(keys) ||
        !Array.isArray(tx.meta?.preTokenBalances) || !Array.isArray(tx.meta?.postTokenBalances)) {
      fail('No matching finalized refund');
    }
    const fromIndex = keys.findIndex(key=>key?.pubkey===original.destination);
    const toIndex = keys.findIndex(key=>key?.pubkey===row.destination);
    const from = tx.meta.preTokenBalances.find(b=>b?.accountIndex===fromIndex &&
      b.mint===original.mint && b.programId===tokenProgram);
    const to = tx.meta.postTokenBalances.find(b=>b?.accountIndex===toIndex &&
      b.mint===original.mint && b.programId===tokenProgram);
    const transfer = instructions.find(ix=>ix?.programId===tokenProgram)?.parsed?.info;
    if (fromIndex < 0 || toIndex < 0 || typeof from?.owner !== 'string' ||
        to?.owner !== original.payer || transfer?.source !== original.destination ||
        !verifyTransfer({ reference: row.reference, payer: from.owner, destination: row.destination,
          mint: original.mint, amount: String(row.amount), created: row.created, expires: Number.MAX_SAFE_INTEGER },tx)) {
      fail('No matching finalized refund');
    }
    settle.run(signature,reference);
    const updated=refund.get(owner,reference);
    if (updated.signature !== signature) fail('Refund signature already used');
    return view(updated);
  };
}
