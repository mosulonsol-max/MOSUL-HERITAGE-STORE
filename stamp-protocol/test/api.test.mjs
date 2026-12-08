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
  const statusBody = await status.json();
  assert.equal(statusBody.systems.length, 13);
  assert.equal(statusBody.decimals, 6);
  assert.equal(statusBody.maxSupplyRaw, '1000000000000');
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

test('factory and governance routes bind mutations to the authenticated identity', async t => {
  const request = await start(t, [
    { id: 'issuer', role: 'issuer', token: issuer }, { id: 'buyer', role: 'member', token: member },
  ]);
  assert.equal((await request('/api/factory')).status, 401);
  assert.equal((await request('/api/governance')).status, 401);
  const register = {
    id: 'register', type: 'create-asset', assetId: 'credit', name: 'Test Credit', symbol: 'CREDIT',
    decimals: 2, maxSupplyRaw: '1000', mintAuthority: 'buyer',
  };
  assert.equal((await request('/api/factory', member, register)).status, 400);
  assert.equal((await request('/api/factory', issuer, register)).status, 200);
  assert.equal((await request('/api/factory', member, {
    id: 'mint', type: 'mint-asset', assetId: 'credit', recipient: 'buyer', amountRaw: '15',
  })).status, 200);
  const { assets } = await (await request('/api/factory', member)).json();
  assert.equal(assets[0].balanceRaw, '15');
  assert.equal(assets[0].mintedRaw, '15');
  assert.equal((await request('/api/governance', member, {
    type: 'propose', id: 'proposal', title: 'Test policy', description: 'Test proposal.', deadline: Date.now() + 86400000,
  })).status, 200);
  assert.equal((await request('/api/governance', member, {
    type: 'vote', id: 'proposal', choice: 'yes', actor: 'issuer',
  })).status, 200);
  assert.equal((await request('/api/governance', member, {
    type: 'vote', id: 'proposal', choice: 'no',
  })).status, 400);
  assert.equal((await request('/api/governance', issuer, {
    type: 'vote', id: 'proposal', choice: 'no',
  })).status, 200);
  assert.equal((await (await request('/api/governance', issuer)).json()).proposals.length, 1);
});
