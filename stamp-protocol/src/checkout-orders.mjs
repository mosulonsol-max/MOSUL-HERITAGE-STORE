import { createHash, timingSafeEqual } from 'node:crypto';
import { CommandError } from './finance.mjs';

const skuPattern = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const receiptPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;
const secretPattern = /^[a-zA-Z0-9_-]{43}$/;
const reasons = new Set(['not-received', 'wrong-item', 'extra-payment', 'other']);
const digest = value => createHash('sha256').update(value).digest();
function fail(message) { throw new CommandError(message); }

export function openCheckoutOrders(db, clock) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS qstamp_stock (
      owner TEXT NOT NULL, sku TEXT NOT NULL, available INTEGER NOT NULL CHECK(available >= 0),
      PRIMARY KEY(owner, sku)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS qstamp_checkout_orders (
      reference TEXT PRIMARY KEY, owner TEXT NOT NULL, sku TEXT NOT NULL, buyer_key BLOB NOT NULL,
      canceled INTEGER NOT NULL DEFAULT 0, fulfillment TEXT, dispute TEXT,
      dispute_resolved INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE INDEX IF NOT EXISTS qstamp_delivery_by_owner
      ON qstamp_checkout_orders(owner, fulfillment) WHERE fulfillment IS NOT NULL;
  `);
  const rowByReference = db.prepare(`SELECT o.*, i.payer,i.amount,i.mint,i.destination,i.created,i.expires,i.tx_signature
    FROM qstamp_checkout_orders o JOIN qstamp_devnet_invoices i USING(reference) WHERE o.reference=?`);
  const getInvoice = db.prepare('SELECT * FROM qstamp_devnet_invoices WHERE reference=? AND owner=?');
  const stock = db.prepare(`INSERT INTO qstamp_stock(owner,sku,available) VALUES(?,?,?)
    ON CONFLICT(owner,sku) DO UPDATE SET available=excluded.available`);
  const reserve = db.prepare('UPDATE qstamp_stock SET available=available-1 WHERE owner=? AND sku=? AND available>0');
  const release = db.prepare('UPDATE qstamp_stock SET available=available+1 WHERE owner=? AND sku=?');
  const insert = db.prepare('INSERT INTO qstamp_checkout_orders(reference,owner,sku,buyer_key) VALUES (?,?,?,?)');
  const cancel = db.prepare('UPDATE qstamp_checkout_orders SET canceled=1 WHERE reference=?');
  const delivered = db.prepare('UPDATE qstamp_checkout_orders SET fulfillment=? WHERE reference=?');
  const otherDelivery = db.prepare(`SELECT 1 FROM qstamp_checkout_orders
    WHERE owner=? AND fulfillment=? AND reference<>? LIMIT 1`);
  const dispute = db.prepare('UPDATE qstamp_checkout_orders SET dispute=?,dispute_resolved=0 WHERE reference=?');
  const resolve = db.prepare('UPDATE qstamp_checkout_orders SET dispute_resolved=1 WHERE reference=?');
  const refundExists = db.prepare('SELECT 1 FROM qstamp_devnet_refunds WHERE invoice=? LIMIT 1');
  const inventory = db.prepare('SELECT sku,available FROM qstamp_stock WHERE owner=? ORDER BY sku LIMIT 100');

  function atomic(operation) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = operation();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function ownerOrder(owner, reference) {
    const row = rowByReference.get(reference);
    if (!row || row.owner !== owner) fail('Checkout not found');
    return row;
  }
  function buyerOrder(reference, buyerKey) {
    if (typeof reference !== 'string' || typeof buyerKey !== 'string' || !secretPattern.test(buyerKey)) {
      fail('Checkout not found');
    }
    const row = rowByReference.get(reference);
    if (!row || !timingSafeEqual(row.buyer_key, digest(buyerKey))) fail('Checkout not found');
    return row;
  }
  function view(row) {
    const payment = row.tx_signature
      ? row.canceled ? 'paid-after-cancel' : 'settled'
      : row.canceled ? 'canceled' : Math.floor(clock() / 1000) > row.expires ? 'expired' : 'awaiting-transfer';
    return { reference: row.reference, sku: row.sku, payment, signature: row.tx_signature,
      payer: row.payer, mint: row.mint, destination: row.destination, amount: row.amount,
      expires: row.expires, fulfillment: row.fulfillment, dispute: row.dispute,
      disputeResolved: Boolean(row.dispute_resolved) };
  }
  return {
    merchant(owner, command) {
      if (!command) return { inventory: inventory.all(owner) };
      const { type, reference, sku, buyerKey, available, deliveryReference } = command;
      if (type === 'set-stock') {
        if (typeof sku !== 'string' || !skuPattern.test(sku) ||
            !Number.isSafeInteger(available) || available < 0 || available > 1_000_000) fail('Invalid stock');
        stock.run(owner, sku, available);
        return { sku, available };
      }
      if (typeof reference !== 'string') fail('Invalid checkout reference');
      return atomic(() => {
        if (type === 'reserve') {
          if (typeof sku !== 'string' || !skuPattern.test(sku) ||
              typeof buyerKey !== 'string' || !secretPattern.test(buyerKey)) fail('Invalid reservation');
          const existing = rowByReference.get(reference);
          const key = digest(buyerKey);
          if (existing) {
            if (existing.owner !== owner || existing.sku !== sku || !timingSafeEqual(existing.buyer_key,key)) {
              fail('Reservation already exists');
            }
            return view(existing);
          }
          const invoice = getInvoice.get(reference, owner);
          if (!invoice || invoice.tx_signature || Math.floor(clock() / 1000) >= invoice.expires) {
            fail('Invoice is not available for checkout');
          }
          if (reserve.run(owner, sku).changes !== 1) fail('Out of stock');
          insert.run(reference, owner, sku, key);
          return view(ownerOrder(owner, reference));
        }
        const row = ownerOrder(owner, reference);
        if (type === 'cancel') {
          if (row.tx_signature) fail('Paid order requires review');
          if (!row.canceled) {
            cancel.run(reference);
            release.run(owner, row.sku);
          }
        } else if (type === 'record-delivery') {
          if (typeof deliveryReference !== 'string' || !receiptPattern.test(deliveryReference)) fail('Invalid delivery reference');
          if (row.fulfillment === deliveryReference) return view(row);
          if (row.fulfillment) fail('Delivery already recorded');
          if (row.canceled || !row.tx_signature || (row.dispute && !row.dispute_resolved)) fail('Order is not deliverable');
          if (refundExists.get(reference)) fail('Order with a refund requires manual fulfillment review');
          if (otherDelivery.get(owner, deliveryReference, reference)) fail('Delivery reference already assigned');
          delivered.run(deliveryReference, reference);
        } else if (type === 'resolve-dispute') {
          if (!row.dispute) fail('No open dispute');
          resolve.run(reference);
        } else if (type !== 'inspect') fail('Unknown checkout command');
        return view(ownerOrder(owner, reference));
      });
    },
    buyer({ type, reference, buyerKey, reason }) {
      if (type !== 'resume' && type !== 'dispute') fail('Unknown buyer command');
      if (type === 'resume') return view(buyerOrder(reference, buyerKey));
      return atomic(() => {
        const row = buyerOrder(reference, buyerKey);
        if (!row.tx_signature || !reasons.has(reason)) fail('Invalid dispute');
        if (row.dispute && !row.dispute_resolved && row.dispute !== reason) fail('Dispute is already open');
        if (!row.dispute) dispute.run(reason, reference);
        return view(buyerOrder(reference, buyerKey));
      });
    },
  };
}
