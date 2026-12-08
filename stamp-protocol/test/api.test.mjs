import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createQstampServer } from '../src/server.mjs';

const issuer = 'test_issuer_token_12345678901234567890';
const member = 'test_member_token_12345678901234567890';

async function start(t, principals, options = {}) {
  const server = createQstampServer({ principals, ...options });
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

test('issuer can pause and resume all sandbox commands with recorded incident actions', async t => {
  const request = await start(t, [
    { id: 'issuer', role: 'issuer', token: issuer }, { id: 'buyer', role: 'member', token: member },
  ]);
  assert.equal((await request('/api/shield', member)).status, 403);
  assert.equal((await request('/api/shield', issuer, { held: true })).status, 200);
  const cmd = { id: 'hold-test', type: 'issue', recipient: 'buyer', amountRaw: '10' };
  assert.equal((await request('/api/commands', issuer, cmd)).status, 503);
  assert.equal((await request('/api/ledger', member)).status, 200);
  assert.equal((await request('/api/shield', issuer, { held: false })).status, 200);
  assert.equal((await request('/api/commands', issuer, cmd)).status, 200);
  const state = await (await request('/api/shield', issuer)).json();
  assert.equal(state.held, false);
  assert.deepEqual(state.events.map(event => event.category), ['incident-release', 'incident-hold']);
});

test('bridge evidence routes reserve once and revalidate without crediting any account', async t => {
  const chain = 'solana-devnet';
  const transactionId = '3'.repeat(88);
  const evidence = {
    chain, transactionId, blockId: '4'.repeat(44), position: 123, confidence: 'finalized',
    confirmations: null, replayKey: chain + ':' + transactionId, operators: ['one', 'two'],
    checkedAt: new Date().toISOString(),
  };
  const request = await start(t, [
    { id: 'issuer', role: 'issuer', token: issuer }, { id: 'buyer', role: 'member', token: member },
  ], { bridgeVerifiers: { [chain]: { verify: async () => evidence, revalidate: async () => evidence } } });
  const command = { type: 'consume', chain, transactionId };
  assert.equal((await request('/api/bridge', member, command)).status, 403);
  assert.equal((await request('/api/bridge', issuer, command)).status, 200);
  const replay = await request('/api/bridge', issuer, command);
  assert.equal((await replay.json()).code, 'REPLAY');
  const validated = await request('/api/bridge', issuer, { ...command, type: 'revalidate' });
  assert.equal((await validated.json()).revision, 2);
  const listing = await (await request('/api/bridge', issuer)).json();
  assert.equal(listing.evidence[0].state, 'confirmed');
  const ledger = await (await request('/api/ledger', issuer)).json();
  assert.equal(ledger.totalSupplyRaw, '0');
});

test('risk scoring is advisory and limited to an authenticated issuer', async t => {
  const { RISK_FEATURES } = await import('../src/risk.mjs');
  const request = await start(t, [
    { id: 'issuer', role: 'issuer', token: issuer }, { id: 'buyer', role: 'member', token: member },
  ]);
  assert.equal((await request('/api/risk', member)).status, 403);
  assert.equal((await request('/api/risk', issuer, { unexpected: 1 })).status, 400);
  const signals = Object.fromEntries(RISK_FEATURES.map(feature => [feature, 1]));
  const verdict = await request('/api/risk', issuer, signals);
  assert.equal(verdict.status, 200);
  assert.equal((await verdict.json()).flagged, true);
  const status = await (await request('/api/risk', issuer)).json();
  assert.equal(status.advisory, true);
  assert.deepEqual(status.history, []);
});
