import assert from 'node:assert/strict';
import test from 'node:test';
import { createRiskEngine, RISK_FEATURES } from '../src/risk.mjs';

function signals(value) {
  return Object.fromEntries(RISK_FEATURES.map((feature) => [feature, value]));
}

function dataset(prefix, positive = 0.9, negative = 0.1) {
  return Array.from({ length: 40 }, (_, index) => {
    const risky = index < 20;
    return {
      id: `${prefix}-observation-${index}`,
      group: `${prefix}-group-${index % 8}`,
      risky,
      signals: signals(risky ? positive : negative),
    };
  });
}

test('risk scoring is advisory, monotonic, and validates every feature', () => {
  const engine = createRiskEngine();
  const quiet = engine.score(signals(0.1));
  const noisy = engine.score(signals(0.9));
  assert.equal(quiet.flagged, false);
  assert.equal(noisy.flagged, true);
  assert.ok(noisy.score > quiet.score);
  assert.equal(engine.status().advisory, true);
  for (const value of [NaN, Infinity, -0.1, 1.1, '1', undefined]) {
    assert.throws(() => engine.score({ ...signals(0), policyViolations: value }), /invalid risk signal/);
  }
  assert.throws(() => engine.score(Object.create(signals(0))), /invalid risk signal/);
});

test('training promotes an improving candidate and rollback restores the prior revision', () => {
  const engine = createRiskEngine();
  const before = engine.score(signals(0.25));
  const training = dataset('train');
  const validation = dataset('validation');
  const result = engine.retrain({ training, validation });
  assert.equal(result.accepted, true);
  assert.equal(result.revision, 1);
  assert.equal(result.candidate.count, 40);
  assert.equal(result.candidate.precision, 1);
  assert.equal(result.candidate.recall, 1);
  assert.ok(result.candidate.brierScore < result.incumbent.brierScore);
  assert.notDeepEqual(engine.score(signals(0.25)), before);
  assert.equal(engine.rollback(), true);
  assert.deepEqual(engine.score(signals(0.25)), before);
  assert.equal(engine.rollback(), false);
  assert.equal(engine.retrain({ training, validation }).revision, 2);
});

test('poor validation rejects the candidate and leaves active scoring unchanged', () => {
  const engine = createRiskEngine();
  const before = engine.score(signals(0.25));
  const result = engine.retrain({ training: dataset('train'), validation: dataset('validation', 0.1, 0.9) });
  assert.equal(result.accepted, false);
  assert.equal(result.candidate.recall, 0);
  assert.deepEqual(engine.score(signals(0.25)), before);
  assert.equal(engine.rollback(), false);
});

test('training rejects weak validation, reused observations, and overlapping groups', () => {
  const engine = createRiskEngine();
  const training = dataset('train');
  assert.throws(
    () => engine.retrain({ training, validation: dataset('validation').slice(0, 10) }),
    /insufficient/,
  );
  const duplicate = dataset('validation');
  duplicate[0].id = training[0].id;
  assert.throws(() => engine.retrain({ training, validation: duplicate }), /overlap/);
  const overlapping = dataset('validation');
  overlapping[0].group = training[0].group;
  assert.throws(() => engine.retrain({ training, validation: overlapping }), /overlap/);
  assert.throws(() => engine.evaluate([training[0], training[0]]), /duplicate/);
  assert.equal(engine.status().revision, 0);
});

test('model evaluation counts each confusion category', () => {
  const engine = createRiskEngine();
  const validation = [
    ...dataset('correct').slice(0, 2),
    ...dataset('correct').slice(20, 22),
    ...dataset('incorrect', 0.1, 0.9).slice(0, 1),
    ...dataset('incorrect', 0.1, 0.9).slice(20, 21),
  ];
  const result = engine.evaluate(validation);
  assert.equal(result.truePositives, 2);
  assert.equal(result.trueNegatives, 2);
  assert.equal(result.falsePositives, 1);
  assert.equal(result.falseNegatives, 1);
  assert.equal(result.precision, 2 / 3);
  assert.equal(result.recall, 2 / 3);
});
