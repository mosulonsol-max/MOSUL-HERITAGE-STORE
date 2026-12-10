import assert from 'node:assert/strict';
import test from 'node:test';
import { observeSource, sourceCoverage } from '../src/competitive-source-monitor.mjs';

const source = { id: 'authority', url: 'https://example.org/canonical',
  alternatives: ['https://example.net/canonical'], markers: ['settlement', 'refund'] };
const bytes = text => ({ status: 200, media: 'text/plain', content: Buffer.from(text) });

test('coverage remains separate from test success and alternate fingerprints are scoped to their URL', async () => {
  const transports = [
    ['fetch', async () => null],
    ['https', async url => url === source.url ? null : bytes('settlement evidence')],
  ];
  const first = await observeSource(source, new Map(), transports);
  assert.equal(first.status, 'observed');
  assert.equal(first.alternate, true);
  assert.equal(first.lastModified, null);
  assert.deepEqual(first.observedMarkers, ['settlement']);
  assert.equal(first.attempts.length, 4);
  const prior = new Map([[source.url, first]]);
  assert.equal((await observeSource(source, prior, transports)).status, 'observed');
  prior.set(first.url, first);
  assert.equal((await observeSource(source, prior, transports)).status, 'unchanged');
  const changed = await observeSource(source, prior, [
    ['https', async url => url === source.url ? null : bytes('refund evidence')],
  ]);
  assert.equal(changed.status, 'changed');
  assert.deepEqual(changed.markerDelta, { gained: ['refund'], missing: ['settlement'] });
  assert.deepEqual(sourceCoverage(true, [changed, { status: 'unavailable' }]),
    { status: 'partial', monitored: 2, observed: 1, unavailable: 1, viaAlternate: 1, viaHttpsFallback: 1 });
  assert.equal(sourceCoverage(false, []).status, 'not-run');
});

test('source monitor refuses insecure alternatives and does not count redirect responses as documents', async () => {
  const transport = ['test', async () => ({ ...bytes('redirect'), status: 302 })];
  await assert.rejects(observeSource({ ...source, alternatives: ['http://example.net/'] }, new Map(), [transport]),
    /Invalid approved/);
  const result = await observeSource(source, new Map(), [transport]);
  assert.equal(result.status, 'unavailable');
  assert.equal(sourceCoverage(true, [result]).status, 'unavailable');
});
