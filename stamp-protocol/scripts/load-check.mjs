import assert from 'node:assert/strict';
import { once } from 'node:events';
import { performance } from 'node:perf_hooks';
import { createQstampServer } from '../src/server.mjs';

const token = 'load_test_token_issuer_only_0123456789';
const server = createQstampServer({ principals: [{ id: 'issuer', role: 'issuer', token }] });
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
const concurrency = 40;
const requests = 1000;
const timings = [];

async function command(id) {
  const before = performance.now();
  const response = await fetch(origin + '/api/commands', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ id: 'load-' + id, type: 'issue', recipient: 'issuer', amountRaw: '1' }),
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).id, 'load-' + id);
  timings.push(performance.now() - before);
}

try {
  const before = performance.now();
  for (let start = 0; start < requests; start += concurrency) {
    await Promise.all(Array.from({ length: concurrency }, (_, offset) => command(start + offset)));
  }
  const elapsed = performance.now() - before;
  const snapshot = await fetch(origin + '/api/ledger', { headers: { authorization: 'Bearer ' + token } });
  const ledger = await snapshot.json();
  assert.equal(ledger.totalSupplyRaw, String(requests));
  assert.equal(ledger.accounts[0].balanceRaw, String(requests));
  timings.sort((a, b) => a - b);
  console.log(JSON.stringify({
    node: process.version, mode: 'loopback in-memory SQLite', requests, concurrency,
    failed: 0, elapsedMs: Math.round(elapsed), p95Ms: Math.round(timings[Math.ceil(requests * 0.95) - 1]),
  }, null, 2));
} finally {
  server.close();
}
