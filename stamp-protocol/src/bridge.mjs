import { DatabaseSync } from 'node:sqlite';
import { ChainEvidenceError } from './chain-verification.mjs';

const solana = 'solana-devnet';
const zcash = 'zcash-testnet';
const solanaTransaction = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
const solanaBlock = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const zcashHash = /^[a-f0-9]{64}$/;
const actorId = /^[a-zA-Z0-9_-]{1,64}$/;
const temporaryFailures = new Set([
  'RPC_UNAVAILABLE', 'NOT_CONFIRMED', 'INCLUSION_UNVERIFIED', 'PROVIDER_DISAGREEMENT', 'CHAIN_MISMATCH',
  'INVALID_EVIDENCE',
]);

export class BridgeError extends ChainEvidenceError {
  constructor(code, message) {
    super(code, message);
    this.name = 'BridgeError';
  }
}

function requireActor(actor) {
  if (typeof actor !== 'string' || !actorId.test(actor)) {
    throw new BridgeError('INVALID_INPUT', 'Invalid bridge account');
  }
}

function requireTransaction(chain, transactionId) {
  if (typeof transactionId !== 'string' ||
      !((chain === solana && solanaTransaction.test(transactionId)) ||
        (chain === zcash && zcashHash.test(transactionId)))) {
    throw new BridgeError('INVALID_INPUT', 'Invalid testnet transaction');
  }
}

function checkedEvidence(evidence, chain, transactionId, requestedBlock) {
  const isSolana = chain === solana;
  if (evidence?.chain !== chain || evidence.transactionId !== transactionId ||
      evidence.replayKey !== chain + ':' + transactionId ||
      typeof evidence.blockId !== 'string' ||
      !(isSolana ? solanaBlock : zcashHash).test(evidence.blockId) ||
      (requestedBlock !== undefined && evidence.blockId !== requestedBlock) ||
      !Number.isSafeInteger(evidence.position) || evidence.position < 0 ||
      evidence.confidence !== (isSolana ? 'finalized' : 'confirmation-depth') ||
      (isSolana ? evidence.confirmations !== null :
        (!Number.isSafeInteger(evidence.confirmations) || evidence.confirmations < 1)) ||
      !Array.isArray(evidence.operators) || evidence.operators.length < 2 ||
      evidence.operators.length > 5 || new Set(evidence.operators).size !== evidence.operators.length ||
      evidence.operators.some(operator => typeof operator !== 'string' || !/^[a-z0-9-]{1,40}$/.test(operator)) ||
      typeof evidence.checkedAt !== 'string' || !Number.isFinite(Date.parse(evidence.checkedAt))) {
    throw new BridgeError('INVALID_EVIDENCE', 'Verifier returned an inconsistent observation');
  }
  const { blockId, position, confidence, confirmations, replayKey, operators, checkedAt } = evidence;
  return { chain, transactionId, blockId, position, confidence, confirmations, replayKey, operators, checkedAt };
}

// A replay reservation is a record of inclusion evidence. It grants no balance,
// payment credit, redemption, or authorization on either chain.
export function openBridgeJournal({ path = ':memory:', verifiers = {} } = {}) {
  const configured = new Map(Object.entries(verifiers));
  for (const [chain, verifier] of configured) {
    if (![solana, zcash].includes(chain) || typeof verifier?.verify !== 'function' ||
        typeof verifier.revalidate !== 'function') throw new TypeError('Invalid testnet verifier configuration');
  }
  const db = new DatabaseSync(path);
  try {
    db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS bridge_evidence (
        chain TEXT NOT NULL CHECK(chain IN ('solana-devnet', 'zcash-testnet')),
        transaction_id TEXT NOT NULL,
        actor TEXT NOT NULL,
        evidence TEXT NOT NULL,
        state TEXT NOT NULL CHECK(state IN ('confirmed', 'unconfirmed', 'chain-changed')),
        reason TEXT,
        revision INTEGER NOT NULL DEFAULT 1 CHECK(revision >= 1),
        updated_at TEXT NOT NULL,
        PRIMARY KEY(chain, transaction_id)
      ) STRICT;
      CREATE INDEX IF NOT EXISTS bridge_evidence_account ON bridge_evidence(actor, updated_at DESC);
    `);
  } catch (error) {
    db.close();
    throw error;
  }

  const insert = db.prepare(`
    INSERT INTO bridge_evidence(chain, transaction_id, actor, evidence, state, updated_at)
    VALUES (?, ?, ?, ?, 'confirmed', ?)
    ON CONFLICT(chain, transaction_id) DO NOTHING
    RETURNING *
  `);
  const find = db.prepare('SELECT * FROM bridge_evidence WHERE chain = ? AND transaction_id = ? AND actor = ?');
  const listByActor = db.prepare(`
    SELECT * FROM bridge_evidence WHERE actor = ? ORDER BY updated_at DESC, chain, transaction_id LIMIT 50
  `);
  const update = db.prepare(`
    UPDATE bridge_evidence SET evidence = ?, state = ?, reason = ?, revision = revision + 1, updated_at = ?
    WHERE chain = ? AND transaction_id = ? AND actor = ?
      AND (revision = ? OR ? = 'chain-changed') AND state <> 'chain-changed'
    RETURNING *
  `);

  function view(record) {
    return {
      evidence: JSON.parse(record.evidence), state: record.state, reason: record.reason,
      revision: record.revision, updatedAt: record.updated_at,
    };
  }

  function verifierFor(chain) {
    const verifier = configured.get(chain);
    if (!verifier) throw new BridgeError('NOT_CONFIGURED', 'Required testnet verifier is not configured');
    return verifier;
  }

  async function consume({ actor, chain, transactionId, blockId } = {}) {
    requireActor(actor);
    requireTransaction(chain, transactionId);
    if ((chain === solana && blockId !== undefined) ||
        (chain === zcash && (typeof blockId !== 'string' || !zcashHash.test(blockId)))) {
      throw new BridgeError('INVALID_INPUT', 'Invalid testnet block input');
    }
    const verifier = verifierFor(chain);
    const evidence = checkedEvidence(await verifier.verify({ transactionId, blockId }), chain, transactionId, blockId);
    const stored = insert.get(chain, transactionId, actor, JSON.stringify(evidence), new Date().toISOString());
    if (!stored) throw new BridgeError('REPLAY', 'This chain transaction already has an evidence reservation');
    return view(stored);
  }

  async function revalidate({ actor, chain, transactionId } = {}) {
    requireActor(actor);
    requireTransaction(chain, transactionId);
    const record = find.get(chain, transactionId, actor);
    if (!record) throw new BridgeError('NOT_FOUND', 'Evidence reservation not found');
    if (record.state === 'chain-changed') return view(record);
    const verifier = verifierFor(chain);
    const previous = JSON.parse(record.evidence);
    let latest = previous;
    let state = 'confirmed';
    let reason = null;
    try {
      latest = checkedEvidence(await verifier.revalidate(previous), chain, transactionId);
      if (latest.blockId !== previous.blockId || latest.position !== previous.position) {
        throw new BridgeError('CHAIN_CHANGED', 'Revalidation observed a different block');
      }
    } catch (error) {
      if (!(error instanceof ChainEvidenceError)) throw error;
      reason = error.code;
      if (reason === 'CHAIN_CHANGED') state = 'chain-changed';
      else if (temporaryFailures.has(reason)) state = 'unconfirmed';
      else throw error;
      latest = previous;
    }
    // Confirmation updates cannot cancel a concurrent, definitive invalidation.
    const changed = update.get(
      JSON.stringify(latest), state, reason, new Date().toISOString(),
      chain, transactionId, actor, record.revision, state,
    );
    if (changed) return view(changed);
    if (state === 'chain-changed') {
      const current = find.get(chain, transactionId, actor);
      if (current?.state === 'chain-changed') return view(current);
    }
    throw new BridgeError('CONFLICT', 'Evidence was updated by another revalidation');
  }

  function list(actor) {
    requireActor(actor);
    return listByActor.all(actor).map(view);
  }

  return Object.freeze({ consume, revalidate, list, close: () => db.close() });
}
