import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createQstampServer } from '../src/server.mjs';

const issuer = 'test_issuer_token_12345678901234567890';
const member = 'test_member_token_12345678901234567890';

async function start(t, principals) {
  const server = createQstampServer({ principals });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const base = 'http://127.0.0.1:' + server.address().port;
  return (route, token, command) => {
    const headers = token ? { authorization: 'Bearer ' + token } : {};
    if (command === undefined) return fetch(base + route, { headers });
    headers['content-type'] = 'application/json';
    return fetch(base + route, { method: 'POST', headers, body: JSON.stringify(command) });
  };
}

test('public dashboard and API status load, with ledger closed by default', async t => {
  const request = await start(t, []);
  const page = await request('/');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Quantum-Ready Security/i);
  const status = await request('/api/status');
  assert.equal((await status.json()).systems.length, 13);
  assert.equal((await request('/api/ledger')).status, 401);
  assert.equal((await request('/api/commands', issuer, {})).status, 401);
});

test('HTTP settlement handles concurrent requests without a negative balance', async t => {
  const request = await start(t, [
    { id: 'issuer', role: 'issuer', token: issuer }, { id: 'buyer', role: 'member', token: member },
  ]);
  const valid = { id: 'fund', type: 'issue', recipient: 'buyer', amountRaw: '10' };
  assert.equal((await request('/api/commands', member, valid)).status, 400);
  assert.equal((await request('/api/commands', issuer, valid)).status, 200);
  const outcomes = await Promise.all(Array.from({ length: 30 }, async (_, index) => {
    const response = await request('/api/commands', member, {
      id: 'transfer-' + index, type: 'transfer', recipient: 'issuer', amountRaw: '1',
    });
    await response.arrayBuffer();
    return response.status;
  }));
  assert.equal(outcomes.filter(status => status === 200).length, 10);
  assert.equal(outcomes.filter(status => status === 400).length, 20);
  const snapshot = await (await request('/api/ledger', member)).json();
  assert.deepEqual(snapshot.accounts, [{ id: 'buyer', balanceRaw: '0' }]);
  assert.equal(snapshot.totalSupplyRaw, '10');
});
