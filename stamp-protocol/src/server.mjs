import {openMonitor} from './aqic-monitor.mjs';
import { createHash, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { CommandError, openFinance, sandboxSupply } from './finance.mjs';
import { createRiskEngine, RISK_FEATURES } from './risk.mjs';
import { createGovernance, GovernanceError } from './governance.mjs';
import { openAssetFactory } from './factory.mjs';
import { openShield } from './shield.mjs';
import { createMintReader } from './mint-link.mjs';
import { openDevnetInvoices } from './devnet-invoices.mjs';
import { openBridgeJournal } from './bridge.mjs';
import { ChainEvidenceError, createTestnetEvidenceVerifier, createZcashEvidenceRpc } from './chain-verification.mjs';
import { createReviewRpc, validateReviewRequest } from './telorith-review-rpc.mjs';
import { createRpc, createConsensusRpc } from './rpc.mjs';

const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/console.mjs', ['console.mjs', 'text/javascript; charset=utf-8']],
  ['/console.css', ['console.css', 'text/css; charset=utf-8']],
  ['/telorith', ['telorith/index.html', 'text/html; charset=utf-8']],
  ['/telorith/site.css', ['telorith/site.css', 'text/css; charset=utf-8']],
  ['/telorith/mark.svg', ['telorith/mark.svg', 'image/svg+xml']],
  ['/telorith/mark.png', ['telorith/mark.png', 'image/png']],
  ['/telorith/metadata.json', ['telorith/metadata.json', 'application/json; charset=utf-8']],
  ['/telorith/wallet-proof', ['telorith/wallet-proof.html', 'text/html; charset=utf-8']],
  ['/telorith/wallet-proof.mjs', ['telorith/wallet-proof.mjs', 'text/javascript; charset=utf-8']],
  ['/telorith/issuance-review', ['telorith/issuance-review.html', 'text/html; charset=utf-8']],
  ['/telorith/issuance-review.mjs', ['telorith/issuance-review.mjs', 'text/javascript; charset=utf-8']],
]);
const hash = value => createHash('sha256').update(value).digest();

const systems = [
  ['core', 'QSTAMP Core', 'sandbox', 'SQLite-backed issuance and transfers with a fixed test-unit supply cap.'],
  ['quantum', 'QSTAMP Quantum', 'sandbox', 'Hybrid signing and encryption with an operator-managed key lifecycle.'],
  ['ai', 'QSTAMP AI', 'sandbox', 'Persistent model promotion, quality thresholds and rollback. Synthetic evaluation only.'],
  ['vault', 'QSTAMP Vault', 'sandbox', 'Internal test-unit deposits and withdrawals.'],
  ['privacy', 'QSTAMP Privacy', 'pending', 'Zero-knowledge proofs and selective disclosure await implementation.'],
  ['factory', 'QSTAMP Factory', 'sandbox', 'Internal asset registration, capped minting and permanent issuance freezes.'],
  ['market', 'QSTAMP Market', 'sandbox', 'Atomic listings and settlement in internal test units.'],
  ['pay', 'QSTAMP Pay', 'sandbox', 'Internal invoices and one-time settlement.'],
  ['bridge', 'QSTAMP Bridge', 'sandbox', 'Test-network evidence journal with replay prevention and canonical revalidation.'],
  ['identity', 'QSTAMP Identity', 'sandbox', 'Preconfigured bearer identities with member and issuer roles.'],
  ['shield', 'QSTAMP Shield', 'sandbox', 'Authentication throttling, incident history and issuer-controlled command holds.'],
  ['api', 'QSTAMP API', 'sandbox', 'Same-origin diagnostics and authenticated ledger routes.'],
  ['governance', 'QSTAMP Governance', 'sandbox', 'Authenticated proposals, ballots and quorum. Decisions are advisory.'],
].map(([id, name, status, description]) => ({ id, name, status, description }));

function respond(res, status, payload) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

async function readCommand(req) {
  if (req.headers['content-type'] !== 'application/json') throw new CommandError('Expected application/json');
  let size = 0;
  const chunks = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 4096) throw new CommandError('Request body too large');
    chunks.push(chunk);
  }
  try {
    const result = JSON.parse(Buffer.concat(chunks));
    if (result && typeof result === 'object' && !Array.isArray(result)) return result;
  } catch {
    // Return the same error for invalid JSON and non-object values.
  }
  throw new CommandError('Expected a JSON object');
}

const defaultBridgeProviders = JSON.stringify({
  'solana-devnet': [
    { id: 'solana', endpoint: 'https://api.devnet.solana.com' },
    { id: 'onfinality', endpoint: 'https://solana-devnet.api.onfinality.io/public' },
  ],
});

function monitorRpc(id, rpc, minimumDelay = 0) {
  let next = Promise.resolve();
  return (method, params) => {
    const current = next.then(async () => {
      try {
        return await rpc(method, params);
      } catch (error) {
        const status = /^RPC HTTP (\d{3})$/.exec(error.message)?.[1];
        const reason = status ?? (error.name === 'TimeoutError' ? 'timeout' : 'transport-or-response');
        console.warn('QSTAMP upstream RPC unavailable', JSON.stringify({ provider: id, method, reason }));
        throw error;
      }
    });
    next = current.then(() => delay(minimumDelay), () => delay(minimumDelay));
    return current;
  };
}

function configuredBridge(raw = defaultBridgeProviders) {
  const configuration = JSON.parse(raw);
  const verifiers = {};
  for (const [chain, entries] of Object.entries(configuration)) {
    const endpoints = entries.map(({ endpoint }) => new URL(endpoint).origin);
    if (new Set(endpoints).size !== entries.length) throw new Error('Independent RPC origins are required');
    const providers = entries.map(({ id, endpoint, authorization }) => ({
      id, rpc: chain === 'zcash-testnet'
        ? monitorRpc(id, createZcashEvidenceRpc(endpoint, { authorization, timeoutMs: 5500 }))
        : monitorRpc(id, createRpc(endpoint, { timeoutMs: 4000 }), 850),
    }));
    verifiers[chain] = createTestnetEvidenceVerifier({ chain, providers });
  }
  return verifiers;
}

export function createQstampServer({ path = ':memory:', principals = [], bridgeVerifiers = {}, mintConfig, invoiceConfig, reviewRpc = createReviewRpc() } = {}) {
  const uniqueIds = new Set();
  const uniqueTokens = new Set();
  const identities = principals.map(({ id, role, token }) => {
    if (!['issuer', 'member'].includes(role) || typeof token !== 'string' ||
        !/^[a-zA-Z0-9_-]{32,128}$/.test(token) || uniqueIds.has(id) || uniqueTokens.has(token)) {
      throw new Error('Invalid sandbox account configuration');
    }
    uniqueIds.add(id);
    uniqueTokens.add(token);
    return { id, role, digest: hash(token) };
  });
  const finance = openFinance(path, principals);
  const monitor=openMonitor(path,createReviewRpc());
  const poll=()=>monitor.sample().catch(()=>console.error('AQIC sampling failed'));
  let polling;
  const risk = createRiskEngine({ databasePath: path });
  const shield = openShield(path);
  const readMint = createMintReader(mintConfig);
  const devnetInvoices = invoiceConfig ? openDevnetInvoices({ ...invoiceConfig, path }) : null;
  const bridge = openBridgeJournal({ path, verifiers: bridgeVerifiers });
  let bridgeChecking = false;
  const factory = openAssetFactory(path, principals);
  const governance = principals.length > 0 ? createGovernance({
    databasePath: path,
    members: principals.map(({ id }) => id),
    quorum: Math.floor(principals.length / 2) + 1,
  }) : null;
  const server = createServer({
    requestTimeout: 10000, headersTimeout: 5000, maxHeaderSize: 8192,
  }, async (req, res) => {
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    const [route] = req.url.split('?');
    const connectPolicy = route === '/telorith/issuance-review' ? "; connect-src 'self' https://solana-rpc.publicnode.com" : '';
    res.setHeader('content-security-policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" + connectPolicy);
    try {
      const asset = assets.get(route);
      if (req.method === 'GET' && asset) {
        const [file, mime] = asset;
        const content = await readFile(new URL('../public/' + file, import.meta.url));
        res.writeHead(200, { 'content-type': mime });
        return res.end(content);
      }
      if (req.method === 'POST' && route === '/api/telorith/issuance-review') {
        const command = await readCommand(req);
        const params = validateReviewRequest(command.method, command.params);
        if (!params || command.jsonrpc !== '2.0' || command.id !== 1) {
          return respond(res, 400, { error: 'Unsupported review request' });
        }
        try {
          return respond(res, 200, { jsonrpc: '2.0', id: 1, result: await reviewRpc(command.method, params) });
        } catch {
          return respond(res, 503, { error: 'Solana review temporarily unavailable' });
        }
      }
      if (req.method === 'GET' && route === '/api/status') {
        return respond(res, 200, {
          environment: principals.length ? 'Sandbox' : 'Read-only sandbox',
          aqicMonitor: monitor.status(),
          reviewRpcHealth: reviewRpc.health?.(),
          systems, ...sandboxSupply, targetInitialPriceUsd: 1, targetInitialFdvUsd: 1000000, risk: risk.status(), bridgeNetworks: Object.keys(bridgeVerifiers),
        });
      }
      if (req.method === 'GET' && route === '/api/mint') {
        return respond(res, 200, await readMint());
      }
      if (req.method === 'POST' && route === '/api/devnet-checkout/resume') {
        if (!devnetInvoices) return respond(res, 503, { error: 'Devnet invoices are not configured' });
        const checkoutCommand = await readCommand(req);
        if (checkoutCommand.type === 'dispute' && shield.held()) return respond(res, 503, { error: 'Sandbox commands paused' });
        return respond(res, 200, devnetInvoices.checkout.buyer(checkoutCommand));
      }
      const isSnapshot = req.method === 'GET' && route === '/api/ledger';
      const isCommand = req.method === 'POST' && route === '/api/commands';
      const isFactory = route === '/api/factory' && ['GET', 'POST'].includes(req.method);
      const isGovernance = route === '/api/governance' && ['GET', 'POST'].includes(req.method);
      const isShield = route === '/api/shield' && ['GET', 'POST'].includes(req.method);
      const isBridge = route === '/api/bridge' && ['GET', 'POST'].includes(req.method);
      const isRisk = route === '/api/risk' && ['GET', 'POST'].includes(req.method);
      const isDevnetInvoice = route === '/api/devnet-invoices' && ['GET','POST'].includes(req.method);
      const isCheckout = route === '/api/devnet-checkout' && ['GET', 'POST'].includes(req.method);
      if (!isCheckout && !isDevnetInvoice && !isSnapshot && !isCommand && !isFactory && !isGovernance && !isShield && !isBridge && !isRisk) {
        return respond(res, 404, { error: 'Route not found' });
      }
      const bearer = /^Bearer ([a-zA-Z0-9_-]{32,128})$/.exec(req.headers.authorization ?? '');
      const digest = bearer && hash(bearer[1]);
      const identity = digest && identities.find(candidate => timingSafeEqual(candidate.digest, digest));
      const retry = identity ? 0 : shield.limiter(req.socket.remoteAddress, true);
      if (retry) {
        res.setHeader('retry-after', retry);
        return respond(res, 429, { error: 'Authentication attempts temporarily limited' });
      }
      if (!identity) return respond(res, 401, { error: 'Sandbox authentication required' });
      if (isShield) {
        if (identity.role !== 'issuer') return respond(res, 403, { error: 'Issuer access required' });
        if (req.method === 'POST') {
          const { held } = await readCommand(req);
          if (typeof held !== 'boolean') throw new CommandError('Expected a boolean hold state');
          shield.setHold(identity.id, held);
        }
        return respond(res, 200, shield.snapshot());
      }
      if (isRisk) {
        if (identity.role !== 'issuer') return respond(res, 403, { error: 'Issuer access required' });
        if (req.method === 'GET') return respond(res, 200, { ...risk.status(), history: risk.history() });
        const signals = await readCommand(req);
        if (Object.keys(signals).length !== RISK_FEATURES.length || RISK_FEATURES.some(feature =>
          !Number.isFinite(signals[feature]) || signals[feature] < 0 || signals[feature] > 1)) {
          throw new CommandError('Expected normalized risk features');
        }
        return respond(res, 200, risk.score(signals));
      }
      const command = req.method === 'POST' ? await readCommand(req) : null;
      if (command && shield.held()) {
        return respond(res, 503, { error: 'Sandbox commands paused by incident hold' });
      }
      if (isCheckout) {
        if (!devnetInvoices) return respond(res, 503, { error: 'Devnet invoices are not configured' });
        if (identity.role !== 'issuer') return respond(res, 403, { error: 'Issuer access required' });
        return respond(res, 200, devnetInvoices.checkout.merchant(identity.id, command));
      }
      if (isDevnetInvoice) {
        if (!devnetInvoices) return respond(res, 503, { error: 'Devnet invoices are not configured' });
        if (identity.role !== 'issuer') return respond(res, 403, { error: 'Issuer access required' });
        if (!command) return respond(res, 200, { invoices: devnetInvoices.list(identity.id) });
        if (command.type === 'create') return respond(res, 201, devnetInvoices.create(identity.id, command));
        if (command.type === 'verify') return respond(res, 200, await devnetInvoices.verify(identity.id, command));
        if (['request-refund', 'verify-refund', 'list-refunds'].includes(command.type)) {
          return respond(res, 200, await devnetInvoices.refunds(identity.id, command));
        }
        throw new CommandError('Unknown Devnet invoice command');
      }
      if (isBridge) {
        if (identity.role !== 'issuer') return respond(res, 403, { error: 'Issuer access required' });
        if (!command) return respond(res, 200, { evidence: bridge.list(identity.id) });
        const { type, chain, transactionId, blockId } = command;
        const input = { actor: identity.id, chain, transactionId, blockId };
        if (!['consume', 'revalidate'].includes(type)) throw new CommandError('Unknown bridge command');
        if (bridgeChecking) return respond(res, 429, { error: 'Another test-network check is in progress' });
        bridgeChecking = true;
        try {
          return respond(res, 200, await bridge[type](input));
        } finally {
          bridgeChecking = false;
        }
      }
      if (isSnapshot) return respond(res, 200, finance.snapshot(identity.id));
      if (isFactory) {
        const result = req.method === 'GET'
          ? factory.snapshot(identity.id)
          : factory.transact(identity.id, command);
        return respond(res, 200, result);
      }
      if (isGovernance) {
        if (req.method === 'GET') return respond(res, 200, { proposals: governance.list() });
        const { type, id, title, description, deadline, choice } = command;
        if (type === 'propose') {
          return respond(res, 200, governance.propose({ id, actor: identity.id, title, description, deadline }));
        }
        if (type === 'vote') return respond(res, 200, governance.vote({ id, actor: identity.id, choice }));
        throw new CommandError('Unknown governance command');
      }
      return respond(res, 200, finance.transact(identity.id, command));
    } catch (error) {
      if (error instanceof CommandError || error instanceof GovernanceError) return respond(res, 400, { error: error.message });
      if (error instanceof ChainEvidenceError) {
        return respond(res, error.code === 'RPC_UNAVAILABLE' ? 503 : 400, { error: error.message, code: error.code });
      }
      console.error('QSTAMP request failed', error.name);
      return respond(res, 500, { error: 'Internal error' });
    }
  });
  server.setTimeout(25000, socket => socket.destroy());
  server.once('listening',()=>{
    if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url){
      poll();
      polling=setInterval(poll,60000);
      polling.unref();
    }
  });
  server.on('close', () => {
    clearInterval(polling);
    monitor.close();
    finance.close();
    devnetInvoices?.close();
    shield.close();
    bridge.close();
    risk.close?.();
    factory.close();
    governance?.close();
  });
  return server;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const principals = JSON.parse(process.env.QSTAMP_SANDBOX_ACCOUNTS ?? '[]');
  const invoiceDestination = process.env.QSTAMP_DEVNET_INVOICE_DESTINATION;
  if (invoiceDestination && process.env.QSTAMP_MINT_NETWORK !== 'devnet') {
    throw Error('Devnet invoices require a Devnet mint');
  }
  const server = createQstampServer({
    invoiceConfig: invoiceDestination ? {
      mint: process.env.QSTAMP_MINT_ADDRESS, destination: invoiceDestination,
      rpc: createConsensusRpc(JSON.parse(process.env.QSTAMP_INVOICE_RPC_ENDPOINTS ?? '["https://api.devnet.solana.com","https://solana-devnet.api.onfinality.io/public"]'), { timeoutMs: 6500 }),
    } : undefined,
    path: process.env.QSTAMP_DB ?? ':memory:', principals,
    bridgeVerifiers: configuredBridge(process.env.QSTAMP_BRIDGE_PROVIDERS),
    mintConfig: { address: process.env.QSTAMP_MINT_ADDRESS, network: process.env.QSTAMP_MINT_NETWORK },
  });
  server.listen(Number(process.env.PORT ?? 8080), '0.0.0.0');
}
