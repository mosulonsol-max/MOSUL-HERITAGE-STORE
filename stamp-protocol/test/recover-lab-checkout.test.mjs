import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

test('checkout recovery rejects a missing Git subtree before publishing any lab results', async t => {
  const cache = await mkdtemp(join(tmpdir(), 'qstamp-invalid-pin-'));
  t.after(() => rm(cache, { recursive: true, force: true }));
  assert.equal(spawnSync('git', ['init', '-q', cache]).status, 0);
  const output = join(cache, 'lab.json');
  const script = fileURLToPath(new URL('../scripts/recover-lab-checkout.mjs', import.meta.url));
  const rejected = spawnSync(process.execPath, [script, 'a'.repeat(40), '0'.repeat(40),
    '--output', output, '--cache', cache, '--cache-only'], { encoding: 'utf8', timeout: 5_000 });
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /Cannot list pinned subtree/);
  await assert.rejects(access(output), { code: 'ENOENT' });
});

test('AQIC rejects an incompatible runtime before accessing checkout state', () => {
  const entry = new URL('../scripts/aqic.mjs', import.meta.url);
  const injected = `Object.defineProperty(process.versions,'node',{value:'22.16.0'});
    process.argv = [process.execPath,'aqic.mjs','--recover'];
    await import(${JSON.stringify(entry.href)});`;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', injected], {
    encoding: 'utf8', timeout: 5_000,
  });
  assert.equal(result.status, 1);
  assert.deepEqual(JSON.parse(result.stderr), {
    category: 'runtime-incompatible', observed: '22.16.0', required: '>=24.15 <25',
  });
});

test('AQIC uses a compatible node from approved runtime candidates before validating the checkout arguments', () => {
  const entry = new URL('../scripts/aqic.mjs', import.meta.url);
  const injected = `Object.defineProperty(process.versions,'node',{value:'22.16.0'});
    process.argv = [process.execPath,'aqic.mjs','--recover'];
    await import(${JSON.stringify(entry.href)});`;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', injected], {
    encoding: 'utf8', timeout: 8_000,
    env: { ...process.env, QSTAMP_APPROVED_NODE24_PATHS: process.execPath },
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Usage: node scripts\/recover-lab-checkout\.mjs/);
});
