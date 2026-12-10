import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { planFollowups } from './aqic.mjs';

// Only this pure, two-input arithmetic grammar is evaluated or emitted.
const definition = /^export function metric\(a, b\) \{ return \((-?\d) \* a\) \+ \((-?\d) \* b\); \}\n$/;
const coefficients = [-1, 0, 1].flatMap(a => [-1, 0, 1].map(b => [a, b]));
const render = ([a, b]) => `export function metric(a, b) { return (${a} * a) + (${b} * b); }\n`;
const evaluate = ([a, b], [left, right]) => a * left + b * right;
const hash = source => createHash('sha256').update(source).digest('hex');

export async function repairMetric({ workspace, examples, validate, experience = [] }) {
  if (!Array.isArray(examples) || examples.length === 0 || examples.length > 32 ||
      !examples.every(row => Array.isArray(row) && row.length === 3 &&
        row.every(value => Number.isSafeInteger(value) && Math.abs(value) <= 1_000_000))) {
    throw Error('Invalid arithmetic examples');
  }
  const target = join(workspace, 'metric.mjs');
  const original = await readFile(target, 'utf8');
  const parsed = definition.exec(original);
  if (!parsed) throw Error('Unsupported arithmetic source');
  const current = parsed.slice(1).map(Number);
  const mismatches = examples.filter(row => evaluate(current, row) !== row[2]).length;
  if (!mismatches) return { status: 'no-observed-mismatch', attempts: [] };

  const candidates = coefficients.filter(pair => examples.every(row => evaluate(pair, row) === row[2]));
  const attempts = [];
  while (candidates.length) {
    let selection = 0;
    let simulation = null;
    if (candidates.length > 1) {
      // A small shortlist bounds CPU use. Only independently accepted experience contributes.
      const shortlist = candidates.slice(0, 8);
      const gain = shortlist.map((pair, index) => 10 - index +
        (experience.includes(pair.join(',')) ? 20 : 0));
      const plan = planFollowups({ gain, cost: gain.map(() => 1), risks: [], pick: 1, budget: 1 });
      selection = plan.decision[0];
      simulation = { exact: selection, simulated: plan.simulated.selection[0],
        optimalMass: plan.optimalMass };
    }
    const [pair] = candidates.splice(selection, 1);
    const source = render(pair);
    let accepted = false;
    try {
      await writeFile(target, source);
      accepted = await validate(target) === true;
    } finally {
      if (!accepted) await writeFile(target, original);
    }
    attempts.push({ coefficients: pair, candidateSha256: hash(source), accepted, simulation });
    if (accepted) return { status: 'accepted-in-sandbox', mismatches, originalSha256: hash(original),
      attempts, learned: pair.join(',') };
  }
  return { status: 'rejected', mismatches, originalSha256: hash(original), attempts };
}
