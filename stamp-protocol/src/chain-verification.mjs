export const SOLANA_DEVNET_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
export const ZCASH_TESTNET_GENESIS = '05a60a92d99d85997cce3b87616c089f6124d7342af37106edc76126334a2c38';

const signatureFormat = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
const solanaHashFormat = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const zcashHashFormat = /^[a-f0-9]{64}$/;
const validPosition = (value) => Number.isSafeInteger(value) && value >= 0;

export class ChainEvidenceError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ChainEvidenceError';
    this.code = code;
  }
}

function assertEvidence(condition, code, message) {
  if (!condition) throw new ChainEvidenceError(code, message);
}

async function readSolana(rpc, { transactionId }) {
  const [genesis, statuses] = await Promise.all([
    rpc('getGenesisHash'),
    rpc('getSignatureStatuses', [[transactionId], { searchTransactionHistory: true }]),
  ]);

  assertEvidence(genesis === SOLANA_DEVNET_GENESIS, 'CHAIN_MISMATCH', 'Unexpected Solana genesis');
  const status = statuses?.value?.[0];
  assertEvidence(
    status?.confirmationStatus === 'finalized' && status.err === null && validPosition(status.slot),
    'NOT_CONFIRMED',
    'Missing, failed or non-finalized Solana transaction',
  );

  const configuration = { commitment: 'finalized', maxSupportedTransactionVersion: 0 };
  const [transaction, block] = await Promise.all([
    rpc('getTransaction', [transactionId, { ...configuration, encoding: 'json' }]),
    rpc('getBlock', [status.slot, { ...configuration, transactionDetails: 'signatures', rewards: false }]),
  ]);
  assertEvidence(
    transaction?.slot === status.slot &&
      transaction.meta?.err === null &&
      transaction.transaction?.signatures?.[0] === transactionId &&
      solanaHashFormat.test(block?.blockhash) &&
      Array.isArray(block.signatures) &&
      block.signatures.includes(transactionId),
    'INCLUSION_UNVERIFIED',
    'Finalized Solana transaction and block do not establish inclusion',
  );
  return { blockId: block.blockhash, position: status.slot };
}

async function readZcash(rpc, { transactionId, blockId, minimumConfirmations }) {
  const [genesis, block, transaction] = await Promise.all([
    rpc('getblockhash', [0]),
    rpc('getblock', [blockId, 1]),
    rpc('getrawtransaction', [transactionId, 1, blockId]),
  ]);
  assertEvidence(genesis === ZCASH_TESTNET_GENESIS, 'CHAIN_MISMATCH', 'Unexpected Zcash genesis');
  assertEvidence(
    block?.hash === blockId &&
      validPosition(block.height) &&
      Array.isArray(block.tx) &&
      block.tx.includes(transactionId) &&
      transaction?.txid === transactionId &&
      transaction.blockhash === blockId &&
      transaction.in_active_chain === true,
    'INCLUSION_UNVERIFIED',
    'Zcash transaction and block do not establish active-chain inclusion',
  );
  assertEvidence(
    Number.isSafeInteger(block.confirmations) && block.confirmations >= minimumConfirmations,
    'NOT_CONFIRMED',
    'Insufficient Zcash confirmation depth',
  );
  assertEvidence(
    (await rpc('getblockhash', [block.height])) === blockId,
    'CHAIN_CHANGED',
    'Zcash canonical block changed during verification',
  );
  return { blockId, position: block.height, confirmations: block.confirmations };
}

// A transport invokes JSON-RPC and returns the result value. Configure independent
// node operators server-side. Distinct labels cannot prove operator independence.
export function createTestnetEvidenceVerifier({ chain, providers, minimumConfirmations = 24 }) {
  const isSolana = chain === 'solana-devnet';
  const isZcash = chain === 'zcash-testnet';
  if (!isSolana && !isZcash) throw new TypeError('Unsupported evidence network');
  if (!Number.isSafeInteger(minimumConfirmations) || minimumConfirmations < 1) {
    throw new TypeError('Invalid Zcash confirmation threshold');
  }
  if (!Array.isArray(providers) || providers.length < 2 || providers.length > 5) {
    throw new TypeError('Configure two to five independent RPC operators');
  }
  const configured = providers.map((provider) => {
    if (!provider || typeof provider.id !== 'string' || !/^[a-z0-9-]{1,40}$/.test(provider.id) ||
        typeof provider.rpc !== 'function') throw new TypeError('Invalid RPC operator');
    return { id: provider.id, rpc: provider.rpc };
  });
  if (new Set(configured.map(({ id }) => id)).size !== configured.length ||
      new Set(configured.map(({ rpc }) => rpc)).size !== configured.length) {
    throw new TypeError('RPC operators must be distinct');
  }

  async function verify({ transactionId, blockId } = {}) {
    if (typeof transactionId !== 'string' ||
        !(isSolana ? signatureFormat : zcashHashFormat).test(transactionId) ||
        (isZcash && (typeof blockId !== 'string' || !zcashHashFormat.test(blockId))) ||
        (isSolana && blockId !== undefined)) throw new TypeError('Invalid transaction evidence input');

    const observations = await Promise.all(configured.map(async ({ rpc }) => {
      try {
        return await (isSolana ? readSolana : readZcash)(rpc, { transactionId, blockId, minimumConfirmations });
      } catch (error) {
        if (error instanceof ChainEvidenceError) throw error;
        throw new ChainEvidenceError('RPC_UNAVAILABLE', 'A required RPC operator is unavailable');
      }
    }));
    const [first] = observations;
    assertEvidence(
      observations.every((entry) => entry.blockId === first.blockId && entry.position === first.position),
      'PROVIDER_DISAGREEMENT',
      'RPC operators disagree on the canonical inclusion block',
    );

    return Object.freeze({
      chain,
      transactionId,
      blockId: first.blockId,
      position: first.position,
      confidence: isSolana ? 'finalized' : 'confirmation-depth',
      confirmations: isZcash ? Math.min(...observations.map((entry) => entry.confirmations)) : null,
      replayKey: `${chain}:${transactionId}`,
      operators: Object.freeze(configured.map(({ id }) => id)),
      checkedAt: new Date().toISOString(),
    });
  }

  async function revalidate(evidence) {
    if (evidence?.chain !== chain || !validPosition(evidence.position) ||
        typeof evidence.blockId !== 'string') throw new TypeError('Invalid prior evidence');
    const latest = await verify({
      transactionId: evidence.transactionId,
      blockId: isZcash ? evidence.blockId : undefined,
    });
    assertEvidence(
      latest.blockId === evidence.blockId && latest.position === evidence.position,
      'CHAIN_CHANGED',
      'Previously observed transaction inclusion has changed',
    );
    return latest;
  }

  return Object.freeze({ verify, revalidate });
}

const zcashReadMethods = new Set(['getblockhash', 'getblock', 'getrawtransaction']);

// zcashd and Zebra accept the legacy JSON-RPC envelope. Keep node credentials
// in server configuration and expose only the methods used by the verifier.
export function createZcashEvidenceRpc(endpoint, { authorization, timeoutMs = 10_000, fetcher = fetch } = {}) {
  const url = new URL(endpoint);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) ||
      url.username || url.password || url.hash ||
      (authorization !== undefined && (typeof authorization !== 'string' ||
        !authorization || /[\r\n]/.test(authorization))) ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000 ||
      typeof fetcher !== 'function') throw new TypeError('Invalid Zcash evidence transport configuration');
  const headers = { 'content-type': 'application/json' };
  if (authorization) headers.authorization = authorization;
  let nextId = 0;

  return async (method, params = []) => {
    if (!zcashReadMethods.has(method) || !Array.isArray(params)) throw new TypeError('Unsupported RPC request');
    const id = ++nextId;
    const response = await fetcher(url, {
      method: 'POST',
      redirect: 'error',
      headers,
      body: JSON.stringify({ jsonrpc: '1.0', id, method, params }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw new Error('Zcash RPC HTTP error');
    const envelope = await response.json();
    if (!envelope || Array.isArray(envelope) || envelope.id !== id ||
        (envelope.error !== undefined && envelope.error !== null) ||
        !Object.hasOwn(envelope, 'result')) throw new Error('Zcash RPC envelope rejected');
    return envelope.result;
  };
}
