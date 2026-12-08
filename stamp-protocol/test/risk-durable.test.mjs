import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createRiskEngine, RISK_FEATURES } from '../src/risk.mjs';

function temporaryDatabase(t) {
  const directory = mkdtempSync(join(tmpdir(), 'qstamp-risk-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return join(directory, 'risk.sqlite');
}

function signals(value) {
  return Object.fromEntries(RISK_FEATURES.map((feature) => [feature, value]));
}

function dataset(prefix, positive = 0.9, negative = 0.1) {
  return Array.from({ length: 40 }, (_, index) => ({
    id: `${prefix}-${index}`,
    group: `${prefix}-group`,
    risky: index < 20,
    signals: signals(index < 20 ? positive : negative),
  }));
}

function observations() {
  return { training: dataset('private-training-id'), validation: dataset('private-validation-id') };
}

test('persisted promotion and rollback survive process-local engine lifecycles', (t) => {
  const databasePath = temporaryDatabase(t);
  const first = createRiskEngine({ databasePath });
  const baseline = first.score(signals(0.4));
  assert.equal(first.retrain(observations()).revision, 1);
  const promoted = first.score(signals(0.4));
  first.close();

  const second = createRiskEngine({ databasePath });
  assert.deepEqual(second.score(signals(0.4)), promoted);
  assert.equal(second.rollback(), true);
  assert.deepEqual(second.score(signals(0.4)), baseline);
  second.close();

  const third = createRiskEngine({ databasePath });
  assert.equal(third.rollback(), false);
  assert.equal(third.retrain(observations()).revision, 2);
  const audit = third.history();
  assert.deepEqual(audit.map(({ type, revision }) => [type, revision]), [
    ['promoted', 2], ['rolled-back', 0], ['promoted', 1],
  ]);
  assert.equal(third.history(1)[0].revision, 2);
  assert.throws(() => third.history(101), /history limit/);
  assert.doesNotMatch(JSON.stringify(audit), /private-training-id|private-validation-id/);
  third.close();
});

test('independent engines use the current persisted model and record rejected candidates', (t) => {
  const databasePath = temporaryDatabase(t);
  const first = createRiskEngine({ databasePath });
  const second = createRiskEngine({ databasePath });
  try {
    assert.equal(first.retrain(observations()).accepted, true);
    assert.equal(second.score(signals(0.4)).revision, 1);
    const result = second.retrain(observations());
    assert.equal(result.accepted, false);
    assert.equal(result.revision, 1);
    assert.equal(result.incumbent.brierScore, result.candidate.brierScore);
    assert.deepEqual(first.history().map(({ type }) => type), ['rejected', 'promoted']);
  } finally {
    second.close();
    first.close();
  }
});

test('a failed audit write leaves the previous revision active', (t) => {
  const databasePath = temporaryDatabase(t);
  const engine = createRiskEngine({ databasePath });
  const admin = new DatabaseSync(databasePath);
  try {
    admin.exec(`
      CREATE TRIGGER fail_risk_audit BEFORE INSERT ON qstamp_risk_audit
      BEGIN SELECT RAISE(ABORT, 'test audit write failure'); END;
    `);
    assert.throws(() => engine.retrain(observations()), /test audit write failure/);
    assert.equal(engine.status().revision, 0);
    assert.deepEqual(engine.history(), []);
    admin.exec('DROP TRIGGER fail_risk_audit');
    assert.equal(engine.retrain(observations()).revision, 1);
  } finally {
    admin.close();
    engine.close();
  }
});

test('malformed stored coefficients cause initialization to fail', (t) => {
  const databasePath = temporaryDatabase(t);
  createRiskEngine({ databasePath }).close();
  const admin = new DatabaseSync(databasePath);
  const state = JSON.parse(admin.prepare('SELECT document FROM qstamp_risk_state').get().document);
  state.active.model.weights[1] = -1;
  admin.prepare('UPDATE qstamp_risk_state SET document = ?').run(JSON.stringify(state));
  admin.close();
  assert.throws(() => createRiskEngine({ databasePath }), /invalid persisted risk model/);
});


test('local lifecycle CLI trains and rolls back through separate processes', (t) => {
  const database = temporaryDatabase(t);
  const script = fileURLToPath(new URL('../scripts/risk-lifecycle.mjs', import.meta.url));
  const training = join(dirname(database), 'training.json');
  const validation = join(dirname(database), 'validation.json');
  writeFileSync(training, JSON.stringify(dataset('train')));
  writeFileSync(validation, JSON.stringify(dataset('validation')));
  const run = (command, ...files) => spawnSync(process.execPath, [script, command, database, ...files], {
    encoding: 'utf8',
  });
  for (const transient of [':memory:', 'file::memory:']) {
    assert.equal(spawnSync(process.execPath, [script, 'status', transient]).status, 1);
  }
  const trained = run('retrain', training, validation);
  assert.equal(trained.status, 0, trained.stderr);
  assert.equal(JSON.parse(trained.stdout).accepted, true);
  assert.equal(JSON.parse(run('status').stdout).revision, 1);
  assert.equal(JSON.parse(run('rollback').stdout).rolledBack, true);
  assert.equal(JSON.parse(run('status').stdout).revision, 0);
  writeFileSync(validation, 'invalid private user data');
  const invalid = run('retrain', training, validation);
  assert.equal(invalid.status, 1);
  assert.doesNotMatch(invalid.stderr, /private user data/);
});
