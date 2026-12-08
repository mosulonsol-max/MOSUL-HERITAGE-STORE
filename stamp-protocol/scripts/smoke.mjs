import assert from 'node:assert/strict';

const origin = new URL(process.argv[2]);
if (origin.protocol !== 'https:' && !(origin.protocol === 'http:' && origin.hostname === '127.0.0.1')) {
  throw new Error('Expected HTTPS or loopback HTTP');
}

async function get(path, expectedStatus = 200) {
  const response = await fetch(new URL(path, origin), {
    redirect: 'error', signal: AbortSignal.timeout(30000),
  });
  assert.equal(response.status, expectedStatus, path);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  return response;
}

const page = await get('/');
assert.match(await page.text(), /Quantum-Ready Security/i);
assert.match((await get('/console.css')).headers.get('content-type'), /^text\/css/);
assert.match((await get('/console.mjs')).headers.get('content-type'), /^text\/javascript/);
const status = await (await get('/api/status')).json();
assert.equal(status.systems.length, 13);
assert.equal(status.maxSupplyRaw, '1000000000000');
assert.equal(status.targetInitialPriceUsd, 1);
assert.equal(status.targetInitialFdvUsd, 1000000);
await get('/api/ledger', 401);
await get('/missing', 404);
console.log(JSON.stringify({
  origin: origin.origin, timestamp: new Date().toISOString(),
  environment: status.environment, checks: 6, result: 'pass',
}));
