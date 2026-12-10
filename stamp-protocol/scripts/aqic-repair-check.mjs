import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { repairMetric } from '../src/aqic-repair.mjs';

const root = await mkdtemp(join(tmpdir(), 'qstamp-arithmetic-repair-'));
try {
  async function exercise(name, original, observed, holdout, experience = []) {
    const workspace = await mkdtemp(join(root, 'candidate-'));
    const file = join(workspace, 'metric.mjs');
    await writeFile(file, original);
    // The search receives examples and a pass/fail outcome. Holdout values stay with the verifier.
    const verifier = `import assert from 'node:assert/strict';
import { metric } from './metric.mjs';
for (const [a,b,expected] of ${JSON.stringify(holdout)}) assert.equal(metric(a,b),expected);`;
    const validate = () => spawnSync(process.execPath, ['--input-type=module', '-e', verifier], {
      cwd: workspace, env: { TZ: 'UTC' }, timeout: 2_000, maxBuffer: 32_768,
    }).status === 0;
    assert.equal(validate(), false);
    const result = await repairMetric({ workspace, examples: observed, validate, experience });
    const rendered = await readFile(file, 'utf8');
    if (result.status === 'accepted-in-sandbox') assert.equal(validate(), true);
    else assert.equal(rendered, original);
    return { name, original, observed, holdoutCount: holdout.length, ...result, rendered };
  }
  const constant = 'export function metric(a, b) { return (1 * a) + (1 * b); }\n';
  const training = await exercise('initial headroom arithmetic', constant, [[4,4,0]],
    [[8,2,6],[2,9,-7],[0,3,-3]]);
  assert.equal(training.status, 'accepted-in-sandbox');
  assert.ok(training.attempts.length > 1);
  const learnedPath = join(root, 'accepted-experience.json');
  await writeFile(learnedPath, JSON.stringify([training.learned]));
  const memory = JSON.parse(await readFile(learnedPath, 'utf8'));
  const unseen = 'export function metric(a, b) { return (1 * a) + (0 * b); }\n';
  const evaluate = experience => exercise('separate headroom fault and held-out inputs', unseen, [[6,6,0]],
    [[13,4,9],[1,12,-11],[5,0,5]], experience);
  const baseline = await evaluate([]);
  const learned = await evaluate(memory);
  assert.equal(learned.status, 'accepted-in-sandbox');
  assert.ok(learned.attempts.length < baseline.attempts.length);
  const rejected = await exercise('formula outside the supported grammar', constant, [[2,2,0]], [[2,1,7]]);
  assert.equal(rejected.status, 'rejected');
  console.log(JSON.stringify({ observedAt: new Date().toISOString(), node: process.version,
    scope: 'isolated arithmetic synthesis, no production promotion', training, baseline, learned, rejected }, null, 2));
} finally {
  await rm(root, { recursive: true, force: true });
}
