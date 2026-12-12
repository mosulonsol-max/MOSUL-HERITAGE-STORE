import { routeCheck } from './aqic-route-check.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { repairArithmeticOperators } from '../src/aqic-unit-repair.mjs';

const moduleFile = new URL('../src/quantum-optimization.mjs', import.meta.url);
const canonical = await readFile(moduleFile, 'utf8');
const verifier = await readFile(new URL('../test/fixtures/aqic-optimizer-verifier.mjs', import.meta.url), 'utf8');
const directory = await mkdtemp(join(tmpdir(), 'qstamp-unit-repair-'));
const target = join(directory, 'optimizer.mjs');
const oracle = join(directory, 'oracle.mjs');
const sha = text => createHash('sha256').update(text).digest('hex');

function validate(file) {
  if (file !== target) throw Error('Unexpected candidate path');
  const result = spawnSync(process.execPath,
    ['--permission', '--allow-fs-read=' + directory, oracle],
    { cwd: directory, env: { TZ: 'UTC' }, timeout: 2500, maxBuffer: 32_768 });
  return result.status === 0;
}

try {
  await writeFile(oracle, verifier, { mode: 0o400 });
  await writeFile(target, canonical);
  assert.equal(validate(target), true, 'Unmodified module must pass the independent verifier');
  const evidence = [];
  for (const [scenario, needle, replacement, canRepair] of [
    ['pairwise utility calculation', 'utility -= risk', 'utility += risk', true],
    ['budget feasibility calculation', 'Math.max(expense - budget, 0)', 'Math.max(expense + budget, 0)', true],
    ['unsupported feasibility mutation', 'countViolation === 0 &&', 'countViolation !== 0 &&', false],
  ]) {
    assert.ok(canonical.includes(needle));
    const mutated = canonical.replace(needle, replacement);
    await writeFile(target, mutated);
    const result = await repairArithmeticOperators(target, validate);
    assert.equal(result.status, canRepair ? 'accepted-in-sandbox' : 'rejected');
    const final = await readFile(target, 'utf8');
    // The reference is checked after the search. It is never passed to AQIC.
    assert.equal(final, canRepair ? canonical : mutated);
    assert.equal(validate(target), canRepair);
    evidence.push({ scenario, finalSha256: sha(final), ...result });
  }
  assert.equal(await readFile(oracle, 'utf8'), verifier);
  assert.equal(await readFile(moduleFile, 'utf8'), canonical);
  console.log(JSON.stringify({ observedAt: new Date().toISOString(), module: 'src/quantum-optimization.mjs',
    scope: 'injected arithmetic defects in a disposable copy of a real project module',
    originalModuleSha256: sha(canonical), oracleSha256: sha(verifier), oraclePassedOnOriginal: true,
    evidence, paymentEvidence: await routeCheck(), publishedPatch: false }, null, 2));
} finally {
  await rm(directory, { recursive: true, force: true });
}
