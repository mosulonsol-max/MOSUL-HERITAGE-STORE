import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { readPinnedArchive } from '../src/aqic-archive.mjs';

test('archive recovery verifies a complete Git subtree using bytes and modes, and rejects mismatches and links', async t => {
  const root = await mkdtemp(join(tmpdir(), 'qstamp-archive-fixture-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-C', root, ...args]);
  git('init', '-q');
  await mkdir(join(root, 'stamp-protocol', 'tree.a'), { recursive: true });
  await writeFile(join(root, 'stamp-protocol', 'tree.a', 'nested'), 'original content');
  await writeFile(join(root, 'stamp-protocol', 'tree.a.txt'), 'script', { mode: 0o755 });
  git('add', '.');
  const rootTree = git('write-tree').toString().trim();
  const pin = git('rev-parse', rootTree + ':stamp-protocol').toString().trim();
  const commit = 'a'.repeat(40);
  const archive = tree => git('archive', '--format=tar.gz', '--prefix=MOSUL-HERITAGE-STORE-' + commit + '/', tree);
  const entries = readPinnedArchive(archive(rootTree), commit, pin);
  assert.equal(entries.length, 2);
  assert.ok(entries.find(entry => entry.path === 'tree.a.txt').executable);
  assert.throws(() => readPinnedArchive(archive(rootTree), commit, '0'.repeat(40)), /subtree mismatch/);
  await symlink('tree.a.txt', join(root, 'stamp-protocol', 'link'));
  git('add', '.');
  assert.throws(() => readPinnedArchive(archive(git('write-tree').toString().trim()), commit, pin),
    /Unsupported TAR entry/);
});
