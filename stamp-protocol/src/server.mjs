import { createHash, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { CommandError, openFinance, sandboxSupply } from './finance.mjs';
import { createRiskEngine } from './risk.mjs';
import { createGovernance, GovernanceError } from './governance.mjs';
import { openAssetFactory } from './factory.mjs';

const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/console.mjs', ['console.mjs', 'text/javascript; charset=utf-8']],
  ['/console.css', ['console.css', 'text/css; charset=utf-8']],
]);
const hash = value => createHash('sha256').update(value).digest();

const systems = [
  ['core', 'QSTAMP Core', 'sandbox', 'SQLite-backed issuance and transfers with a fixed test-unit supply cap.'],
  ['quantum', 'QSTAMP Quantum', 'partial', 'Application-layer cryptographic library. Operational key lifecycle remains open.'],
  ['ai', 'QSTAMP AI', 'partial', 'Bounded advisory risk model. Synthetic evaluation only.'],
  ['vault', 'QSTAMP Vault', 'sandbox', 'Internal test-unit deposits and withdrawals.'],
  ['privacy', 'QSTAMP Privacy', 'pending', 'Zero-knowledge proofs and selective disclosure await implementation.'],
  ['factory', 'QSTAMP Factory', 'sandbox', 'Internal asset registration, capped minting and permanent issuance freezes.'],
  ['market', 'QSTAMP Market', 'sandbox', 'Atomic listings and settlement in internal test units.'],
  ['pay', 'QSTAMP Pay', 'sandbox', 'Internal invoices and one-time settlement.'],
  ['bridge', 'QSTAMP Bridge', 'partial', 'Read-only chain verification library. Bridge transfers are disabled.'],
  ['identity', 'QSTAMP Identity', 'sandbox', 'Preconfigured bearer identities with member and issuer roles.'],
  ['shield', 'QSTAMP Shield', 'partial', 'Request limits, authentication and transaction audit history.'],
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

export function createQstampServer({ path = ':memory:', principals = [] } = {}) {
  const uniqueIds = new Set();
  const uniqueTokens = new Set();
  const identities = principals.map(({ id, role, token }) => {
    if (!['issuer', 'member'].includes(role) || typeof token !== 'string' ||
        !/^[a-zA-Z0-9_-]{32,128}$/.test(token) || uniqueIds.has(id) || uniqueTokens.has(token)) {
      throw new Error('Invalid sandbox account configuration');
    }
    uniqueIds.add(id);
    uniqueTokens.add(token);
    return { id, digest: hash(token) };
  });
  const finance = openFinance(path, principals);
  const risk = createRiskEngine();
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
    res.setHeader('content-security-policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      const [route] = req.url.split('?');
      const asset = assets.get(route);
      if (req.method === 'GET' && asset) {
        const [file, mime] = asset;
        const content = await readFile(new URL('../public/' + file, import.meta.url));
        res.writeHead(200, { 'content-type': mime });
        return res.end(content);
      }
      if (req.method === 'GET' && route === '/api/status') {
        return respond(res, 200, {
          environment: principals.length ? 'Sandbox' : 'Read-only sandbox',
          systems, ...sandboxSupply, targetInitialPriceUsd: 1, targetInitialFdvUsd: 1000000, risk: risk.status(),
        });
      }
      const isSnapshot = req.method === 'GET' && route === '/api/ledger';
      const isCommand = req.method === 'POST' && route === '/api/commands';
      const isFactory = route === '/api/factory' && ['GET', 'POST'].includes(req.method);
      const isGovernance = route === '/api/governance' && ['GET', 'POST'].includes(req.method);
      if (!isSnapshot && !isCommand && !isFactory && !isGovernance) {
        return respond(res, 404, { error: 'Route not found' });
      }
      const bearer = /^Bearer ([a-zA-Z0-9_-]{32,128})$/.exec(req.headers.authorization ?? '');
      const digest = bearer && hash(bearer[1]);
      const identity = digest && identities.find(candidate => timingSafeEqual(candidate.digest, digest));
      if (!identity) return respond(res, 401, { error: 'Sandbox authentication required' });
      if (isSnapshot) return respond(res, 200, finance.snapshot(identity.id));
      if (isFactory) {
        const result = req.method === 'GET'
          ? factory.snapshot(identity.id)
          : factory.transact(identity.id, await readCommand(req));
        return respond(res, 200, result);
      }
      if (isGovernance) {
        if (req.method === 'GET') return respond(res, 200, { proposals: governance.list() });
        const { type, id, title, description, deadline, choice } = await readCommand(req);
        if (type === 'propose') {
          return respond(res, 200, governance.propose({ id, actor: identity.id, title, description, deadline }));
        }
        if (type === 'vote') return respond(res, 200, governance.vote({ id, actor: identity.id, choice }));
        throw new CommandError('Unknown governance command');
      }
      return respond(res, 200, finance.transact(identity.id, await readCommand(req)));
    } catch (error) {
      if (error instanceof CommandError || error instanceof GovernanceError) return respond(res, 400, { error: error.message });
      console.error('QSTAMP request failed', error.name);
      return respond(res, 500, { error: 'Internal error' });
    }
  });
  server.setTimeout(12000, socket => socket.destroy());
  server.on('close', () => {
    finance.close();
    factory.close();
    governance?.close();
  });
  return server;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const principals = JSON.parse(process.env.QSTAMP_SANDBOX_ACCOUNTS ?? '[]');
  const server = createQstampServer({ path: process.env.QSTAMP_DB ?? ':memory:', principals });
  server.listen(Number(process.env.PORT ?? 8080), '0.0.0.0');
}
