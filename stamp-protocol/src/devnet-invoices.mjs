import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { supplyCapRaw } from './supply.mjs';
import { openDevnetRefunds } from './devnet-refunds.mjs';
import { openCheckoutOrders } from './checkout-orders.mjs';
import { CommandError } from './finance.mjs';

const slotGenesis = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const memoProgram = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
const tokenProgram = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const address = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const signature = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;

export function verifyInvoicePayment(invoice, tx) {
  const message = tx?.transaction?.message;
  if (tx?.meta?.err !== null || !Array.isArray(message?.instructions) ||
      !Array.isArray(message.accountKeys) || !Array.isArray(tx.meta.preTokenBalances) ||
      !Array.isArray(tx.meta.postTokenBalances) || !Number.isSafeInteger(tx.blockTime) || tx.blockTime < invoice.created || tx.blockTime > invoice.expires ||
      !message.accountKeys.some(key => key?.pubkey === invoice.payer && key.signer === true)) return false;
  const memos = message.instructions.filter(ix => ix?.programId === memoProgram);
  const transfers = message.instructions.filter(ix => ix?.programId === tokenProgram);
  if (memos.length !== 1 || memos[0].parsed !== invoice.reference || transfers.length !== 1) return false;
  const { type, info } = transfers[0].parsed ?? {};
  if (type !== 'transferChecked' || info?.mint !== invoice.mint || info.destination !== invoice.destination ||
      info.authority !== invoice.payer || info.tokenAmount?.amount !== invoice.amount ||
      info.tokenAmount.decimals !== 6) return false;
  const index = message.accountKeys.findIndex(key => key?.pubkey === invoice.destination);
  if (index < 0) return false;
  const matches = balance => balance?.accountIndex === index && balance.mint === invoice.mint &&
    balance.programId === tokenProgram && balance.uiTokenAmount?.decimals === 6;
  const before = tx.meta.preTokenBalances?.find(matches)?.uiTokenAmount?.amount;
  const after = tx.meta.postTokenBalances?.find(matches)?.uiTokenAmount?.amount;
  return typeof before === 'string' && typeof after === 'string' && /^\d+$/.test(before) &&
    /^\d+$/.test(after) && BigInt(after) - BigInt(before) === BigInt(invoice.amount);
}

export function openDevnetInvoices({ path, mint, destination, rpc, clock = Date.now }) {
  if (!address.test(mint) || !address.test(destination) || typeof rpc !== 'function') {
    throw Error('Invalid Devnet invoice configuration');
  }
  const db = new DatabaseSync(path, { timeout: 5000 });
  db.exec(`
    CREATE TABLE IF NOT EXISTS qstamp_devnet_invoices (
      reference TEXT PRIMARY KEY, owner TEXT NOT NULL, payer TEXT NOT NULL, amount TEXT NOT NULL,
      mint TEXT NOT NULL, destination TEXT NOT NULL, created INTEGER NOT NULL,
      expires INTEGER NOT NULL, tx_signature TEXT UNIQUE
    ) STRICT;
  `);
  const insert = db.prepare('INSERT INTO qstamp_devnet_invoices VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)');
  const find = db.prepare('SELECT * FROM qstamp_devnet_invoices WHERE reference = ? AND owner = ?');
  const list = db.prepare('SELECT * FROM qstamp_devnet_invoices WHERE owner = ? ORDER BY rowid DESC LIMIT 30');
  const settle = db.prepare(`UPDATE OR IGNORE qstamp_devnet_invoices SET tx_signature = ?
    WHERE reference = ? AND owner = ? AND tx_signature IS NULL RETURNING *`);
  const view = ({ owner, tx_signature, ...row }) => ({ ...row, signature: tx_signature,
    state: tx_signature ? 'settled' : Math.floor(clock() / 1000) > row.expires ? 'expired' : 'awaiting-transfer' });
  async function readFinalized(txSignature) {
    if (await rpc('getGenesisHash') !== slotGenesis) throw Error('Unexpected invoice network');
    const tx = await rpc('getTransaction', [txSignature, {
      encoding: 'jsonParsed', commitment: 'finalized', maxSupportedTransactionVersion: 1,
    }]);
    return tx?.transaction?.signatures?.[0] === txSignature ? tx : null;
  }
  return {
    refunds: openDevnetRefunds(db, clock, readFinalized, verifyInvoicePayment),
    checkout: openCheckoutOrders(db, clock),
    create(owner, { payer, amount } = {}) {
      if (typeof payer !== 'string' || !address.test(payer) || typeof amount !== 'string' ||
          !/^[1-9]\d{0,12}$/.test(amount) || BigInt(amount) > supplyCapRaw(6)) {
        throw new CommandError('Invalid payer or raw amount');
      }
      const reference = 'qstamp-devnet:' + randomUUID();
      const now = Math.floor(clock() / 1000);
      insert.run(reference, owner, payer, amount, mint, destination, now, now + 3600);
      return view(find.get(reference, owner));
    },
    async verify(owner, { reference, signature: txSignature } = {}) {
      if (typeof reference !== 'string' || typeof txSignature !== 'string' || !signature.test(txSignature)) {
        throw new CommandError('Invalid reference or transaction signature');
      }
      const invoice = find.get(reference, owner);
      if (!invoice) throw new CommandError('Invoice not found');
      if (invoice.tx_signature === txSignature) return view(invoice);
      if (invoice.tx_signature) throw new CommandError('Invoice already settled');
      const tx = await readFinalized(txSignature);
      if (!verifyInvoicePayment(invoice, tx)) {
        throw new CommandError('No matching finalized Devnet payment');
      }
      const changed = settle.get(txSignature, reference, owner);
      const latest = changed ?? find.get(reference, owner);
      if (latest.tx_signature !== txSignature) throw new CommandError('Payment already used');
      return view(latest);
    },
    list: owner => list.all(owner).map(view),
    close: () => db.close(),
  };
}
