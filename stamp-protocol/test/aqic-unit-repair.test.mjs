import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

test('AQIC repairs two optimizer defects in disposable copies and rolls back unsupported edits', () => {
  const script = fileURLToPath(new URL('../scripts/aqic-unit-repair-check.mjs', import.meta.url));
  const report = JSON.parse(execFileSync(process.execPath, [script], { timeout: 15_000, encoding: 'utf8' }));
  assert.equal(report.publishedPatch, false);
  assert.equal(report.oraclePassedOnOriginal, true);
  assert.equal(report.paymentEvidence.results.length,2);
  for(const r of report.paymentEvidence.results) assert.equal(r.status,"accepted-in-sandbox");
  assert.equal(report.evidence.length, 3);
  for (const result of report.evidence.slice(0, 2)) {
    assert.equal(result.baselinePassed, false);
    assert.equal(result.status, 'accepted-in-sandbox');
    assert.ok(result.attempts.some(attempt => !attempt.accepted));
    assert.equal(result.finalSha256, report.originalModuleSha256);
  }
  const unsupported = report.evidence[2];
  assert.equal(unsupported.status, 'rejected');
  assert.equal(unsupported.finalSha256, unsupported.originalSha256);
});
