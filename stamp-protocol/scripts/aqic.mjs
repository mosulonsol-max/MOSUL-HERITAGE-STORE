import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { planFollowups } from '../src/aqic.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const probes = [
  ['recovery', 'scripts/autonomous-recovery-check.mjs', []],
  ['crash', 'scripts/crash-recovery.mjs', []],
  ['quantum-simulation', 'scripts/quantum-benchmark.mjs', ['--verify']],
  ['risk-lifecycle', '--test', ['test/risk.test.mjs']],
  ['arithmetic-repair', 'scripts/aqic-repair-check.mjs', []],
  ['ising-scale', 'scripts/aqic-ising-scale.mjs', []],
  ['universal-payments', '--test', ['test/upse.test.mjs']],
];

function runProbe(index) {
  const [id, script, args] = probes[index];
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: root, encoding: 'utf8', timeout: 20_000, maxBuffer: 512 * 1024,
    env: { TZ: 'UTC' },
  });
  return { id, passed: result.status === 0, status: result.status, error: result.error?.code ?? null };
}

const monitored = probes.map((_, index) => runProbe(index));
const countFailed = monitored.filter(result => !result.passed).length;
// Cost and utility use declared ordinal units, not latency, dollars or probabilities.
const model = { gain: monitored.map(result => result.passed ? 3 : 9), cost: [2, 2, 3, 3, 3, 2, 3],
  risks: [[0, 1, 1]], pick: 2, budget: 5 };
const selection = planFollowups(model);
const followups = selection.decision?.map(runProbe) ?? [];
const passed = countFailed === 0 && followups.length === model.pick && followups.every(result => result.passed);
const report = { observedAt: new Date().toISOString(), scope: 'isolated diagnostic supervisor',
  monitored, model, selection, followups, passed, productionPromotion: false };
const arg = process.argv[2];
if (arg) {
  if (!arg.startsWith('--journal=') || !arg.slice(10) || process.argv.length !== 3) throw Error('Expected --journal=PATH');
  const db = new DatabaseSync(arg.slice(10));
  try {
    db.exec('PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS aqic_runs (id INTEGER PRIMARY KEY, recorded_at TEXT NOT NULL, report TEXT NOT NULL) STRICT');
    db.prepare('INSERT INTO aqic_runs(recorded_at,report) VALUES (?,?)').run(report.observedAt, JSON.stringify(report));
  } finally {
    db.close();
  }
}
console.log(JSON.stringify(report, null, 2));
if (!passed) process.exitCode = 1;
