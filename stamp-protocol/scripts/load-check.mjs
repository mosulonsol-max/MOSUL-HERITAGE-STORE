import assert from 'node:assert/strict';
import { once } from 'node:events';
import { performance } from 'node:perf_hooks';
import { createQstampServer } from '../src/server.mjs';

const input = process.argv[2] ?? '1000';
const requests = Number(input);
if (!/^\d+$/.test(input) || !Number.isSafeInteger(requests) || requests < 1 || requests > 100_000) {
  throw new Error('Provide a transaction count from 1 through 100000');
}
const startedAt = new Date().toISOString();
const startCpu = process.cpuUsage();
const token = 'load_test_token_issuer_only_0123456789';
const server = createQstampServer({ principals: [{ id: 'issuer', role: 'issuer', token }] });
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
const concurrency = 40;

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
    await Promise.all(Array.from({ length: Math.min(concurrency, requests - start) }, (_, offset) => command(start + offset)));
  }
  const elapsed = performance.now() - before;
  const snapshot = await fetch(origin + '/api/ledger', { headers: { authorization: 'Bearer ' + token } });
  const ledger = await snapshot.json();
  assert.equal(ledger.totalSupplyRaw, String(requests));
  assert.equal(ledger.accounts[0].balanceRaw, String(requests));
  timings.sort((a, b) => a - b);
  console.log(JSON.stringify({
    node: process.version, mode: 'loopback in-memory SQLite', requests, concurrency,
    startedAt, failed: 0, peakRssKiB: process.resourceUsage().maxRSS,
    cpuMs: Math.round((process.cpuUsage(startCpu).user + process.cpuUsage(startCpu).system) / 1000),
    transactionsPerSecond: Math.round(requests * 1000 / elapsed),
    elapsedMs: Math.round(elapsed), p95Ms: Math.round(timings[Math.ceil(requests * 0.95) - 1]),
  }, null, 2));
} finally {
  server.close();
}
