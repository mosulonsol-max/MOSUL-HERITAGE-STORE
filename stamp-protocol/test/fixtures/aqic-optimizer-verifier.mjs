import assert from 'node:assert/strict';

const { enumerate, probabilities } = await import('./optimizer.mjs');

for (const sample of [
  { gain: [11, 7, 9], cost: [3, 2, 4], risks: [[0, 2, 6], [1, 2, 3]], pick: 2, budget: 6 },
  { gain: [5, 8, 13, 3], cost: [1, 3, 2, 4], risks: [[0, 1, 4], [1, 3, 5]], pick: 3, budget: 6 },
  { gain: [2, 4], cost: [1, 1], risks: [], pick: 1, budget: 1 },
]) {
  const states = enumerate(sample);
  assert.equal(states.length, 2 ** sample.gain.length);
  assert.equal(new Set(states.map(state => state.selection.join(','))).size, states.length);
  for (const state of states) {
    const members = new Set(state.selection);
    let gain = 0;
    let spend = 0;
    for (const member of members) {
      gain += sample.gain[member];
      spend += sample.cost[member];
    }
    const penalty = sample.risks.filter(([a, b]) => members.has(a) && members.has(b))
      .reduce((total, pair) => total + pair[2], 0);
    assert.equal(state.utility, gain - penalty);
    assert.equal(state.feasible, spend <= sample.budget && members.size === sample.pick);
    const span = [...sample.gain, ...sample.risks.map(pair => pair[2]), 1].reduce((a, b) => a + b);
    const expected = (sample.pick - members.size) ** 2 + Math.max(0, spend - sample.budget) ** 2 -
      (gain - penalty) / span;
    assert.ok(Math.abs(state.energy - expected) < 1e-10);
  }
  const distribution = probabilities(states, sample.gain.length, 0.71, 0.3);
  assert.equal(distribution.length, states.length);
  assert.ok(distribution.every(value => Number.isFinite(value) && value >= 0));
}
