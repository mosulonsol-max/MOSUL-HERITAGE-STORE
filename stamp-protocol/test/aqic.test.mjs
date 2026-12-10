import assert from 'node:assert/strict';
import test from 'node:test';
import { planFollowups } from '../src/aqic.mjs';

test('AQIC respects hard resource and cardinality constraints despite higher infeasible utility', () => {
  const result = planFollowups({ gain: [100, 7, 9], cost: [8, 2, 3], risks: [], pick: 2, budget: 5 });
  assert.deepEqual(result.decision, [1, 2]);
  assert.equal(result.exact.utility, 16);
  assert.ok(result.simulated.feasible);
  assert.equal(result.candidateCount, 8);
  assert.ok(result.optimalMass >= 0 && result.optimalMass <= 1);
});

test('AQIC declines impossible models and enforces simulator size limits', () => {
  assert.equal(planFollowups({ gain: [3, 2], cost: [2, 2], risks: [], pick: 1, budget: 1 }).decision, null);
  assert.throws(() => planFollowups({ gain: Array(9).fill(1), cost: Array(9).fill(1), risks: [], pick: 1, budget: 1 }),
    /bounded/);
});
