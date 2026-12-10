import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { restoreFromGitHub } from '../src/aqic-github-checkout.mjs';

const commit = 'a'.repeat(40);
const root = 'b'.repeat(40);
const subtree = 'c'.repeat(40);
const source = Buffer.from('expected');
const blob = createHash('sha1').update(`blob ${source.length}\0`).update(source).digest('hex');

function fixture({ tamper = false, truncated = false } = {}) {
  return async url => {
    if (url.endsWith('/commits/' + commit)) return Response.json({ sha: commit, tree: { sha: root } });
    if (url.endsWith('/trees/' + root)) return Response.json({ sha: root, truncated: false,
      tree: [{ path: 'stamp-protocol', type: 'tree', sha: subtree }] });
    if (url.endsWith('/trees/' + subtree + '?recursive=1')) return Response.json({ sha: subtree, truncated,
      tree: [{ path: 'nested/source.mjs', type: 'blob', mode: '100644', sha: blob, size: source.length }] });
    return new Response(tamper ? 'modified' : source);
  };
}

test('GitHub recovery materializes verified bytes without relying on a Git checkout', async t => {
  const destination = await mkdtemp(join(tmpdir(), 'qstamp-api-test-'));
  t.after(() => rm(destination, { recursive: true, force: true }));
  assert.equal(await restoreFromGitHub({ commit, subtree, destination, request: fixture() }), 1);
  assert.deepEqual(await readFile(join(destination, 'nested/source.mjs')), source);
});

test('GitHub recovery rejects a truncated manifest and a same-size tampered blob', async t => {
  const destination = await mkdtemp(join(tmpdir(), 'qstamp-api-bad-'));
  t.after(() => rm(destination, { recursive: true, force: true }));
  await assert.rejects(restoreFromGitHub({ commit, subtree, destination, request: fixture({ truncated: true }) }),
    /subtree incomplete/);
  await assert.rejects(restoreFromGitHub({ commit, subtree, destination, request: fixture({ tamper: true }) }),
    /blob mismatch/);
  await assert.rejects(readFile(join(destination, 'nested/source.mjs')), { code: 'ENOENT' });
});
