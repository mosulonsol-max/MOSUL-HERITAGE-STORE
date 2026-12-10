import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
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
const persistent = process.argv[3] === '--persistent';
if (process.argv.length > 4 || (process.argv[3] && !persistent)) {
  throw new Error('Expected optional --persistent');
}
const directory = persistent ? await mkdtemp(join(tmpdir(), 'qstamp-load-')) : null;
const path = directory ? join(directory, 'ledger.sqlite') : ':memory:';
let server;
let origin;

async function startServer() {
  server = createQstampServer({ path, principals: [{ id: 'issuer', role: 'issuer', token }] });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = 'http://127.0.0.1:' + server.address().port;
}

async function closeServer() {
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}
const concurrency = 40;

const timings = [];

async function command(id, measure = true) {
  const before = performance.now();
  const response = await fetch(origin + '/api/commands', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ id: 'load-' + id, type: 'issue', recipient: 'issuer', amountRaw: '1' }),
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).id, 'load-' + id);
  if (measure) timings.push(performance.now() - before);
}

async function verifyLedger() {
  const snapshot = await fetch(origin + '/api/ledger', {
    headers: { authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(10_000),
  });
  assert.equal(snapshot.status, 200);
  const ledger = await snapshot.json();
  assert.equal(ledger.totalSupplyRaw, String(requests));
  assert.equal(ledger.accounts[0].balanceRaw, String(requests));
}

try {
  await startServer();
  const before = performance.now();
  for (let start = 0; start < requests; start += concurrency) {
    await Promise.all(Array.from({ length: Math.min(concurrency, requests - start) }, (_, offset) => command(start + offset)));
  }
  const elapsed = performance.now() - before;
  await verifyLedger();
  let restart = null;
  if (persistent) {
    await closeServer();
    const restartStart = performance.now();
    await startServer();
    const retried = Math.min(requests, concurrency);
    await Promise.all(Array.from({ length: retried }, (_, index) => command(index, false)));
    await verifyLedger();
    const database = new DatabaseSync(path, { readOnly: true });
    try {
      assert.equal(database.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
      assert.equal(database.prepare('SELECT COUNT(*) AS count FROM commands').get().count, requests);
    } finally {
      database.close();
    }
    restart = { replayed: retried, duplicateEffects: 0, integrity: 'ok',
      restartAndVerifyMs: Math.round(performance.now() - restartStart) };
  }
  timings.sort((a, b) => a - b);
  console.log(JSON.stringify({
    node: process.version, mode: persistent ? 'loopback on-disk SQLite' : 'loopback in-memory SQLite', requests, concurrency, restart,
    startedAt, failed: 0, peakRssKiB: process.resourceUsage().maxRSS,
    cpuMs: Math.round((process.cpuUsage(startCpu).user + process.cpuUsage(startCpu).system) / 1000),
    transactionsPerSecond: Math.round(requests * 1000 / elapsed),
    elapsedMs: Math.round(elapsed), p95Ms: Math.round(timings[Math.ceil(requests * 0.95) - 1]),
  }, null, 2));
} finally {
  try { if (server?.listening) await closeServer(); }
  finally { if (directory) await rm(directory, { recursive: true, force: true }); }
}
