import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

test('AQIC synthesizes arithmetic source under an independent holdout and reuses accepted experience', () => {
  const script = fileURLToPath(new URL('../scripts/aqic-repair-check.mjs', import.meta.url));
  const result = JSON.parse(execFileSync(process.execPath, [script], { timeout: 12_000, encoding: 'utf8' }));
  assert.equal(result.training.attempts.filter(attempt => attempt.accepted).length, 1);
  assert.ok(result.training.attempts.slice(0, -1).every(attempt => !attempt.accepted));
  assert.notEqual(result.learned.rendered, result.learned.original);
  assert.equal(result.learned.attempts.length, 1);
  assert.ok(result.baseline.attempts.length > 1);
  assert.equal(result.rejected.rendered, result.rejected.original);
});
