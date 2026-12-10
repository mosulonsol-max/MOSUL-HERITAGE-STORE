import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

function random(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

function measure(run) {
  const start = performance.now();
  const score = run();
  return { score, elapsedMs: Number((performance.now() - start).toFixed(4)) };
}

const instances = [];
for (const variables of [4, 8, 12, 16, 20, 32]) {
  const sample = random(31 + variables);
  const fields = Array.from({ length: variables }, () => Math.floor(sample() * 11) - 5);
  const links = Array.from({ length: variables - 1 }, () => Math.floor(sample() * 15) - 7);
  const classical = measure(() => {
    let minus = -fields[0];
    let plus = fields[0];
    for (let i = 1; i < variables; i++) {
      [minus, plus] = [
        Math.max(minus + links[i - 1], plus - links[i - 1]) - fields[i],
        Math.max(minus - links[i - 1], plus + links[i - 1]) + fields[i],
      ];
    }
    return Math.max(minus, plus);
  });
  const repetitions = [11, 107, 313].map(seed => measure(() => {
    const draw = random(seed);
    const spins = fields.map(() => draw() < 0.5 ? -1 : 1);
    let score = spins.reduce((sum, spin, i) =>
      sum + fields[i] * spin + (i ? links[i - 1] * spins[i - 1] * spin : 0), 0);
    let best = score;
    const updates = 160 * variables;
    for (let step = 0; step < updates; step++) {
      const i = Math.floor(draw() * variables);
      const local = fields[i] + (i ? links[i - 1] * spins[i - 1] : 0) +
        (i + 1 < variables ? links[i] * spins[i + 1] : 0);
      const delta = -2 * spins[i] * local;
      const temperature = 8 * (1 - step / updates) + 0.1;
      if (delta >= 0 || draw() < Math.exp(delta / temperature)) {
        spins[i] *= -1;
        score += delta;
        best = Math.max(best, score);
      }
    }
    return best;
  }));
  assert.ok(repetitions.every(result => result.score <= classical.score));
  instances.push({ variables, searchSpace: String(2n ** BigInt(variables)), classical,
    annealing: repetitions.map(result => ({ ...result, optimumGap: classical.score - result.score })) });
}
console.log(JSON.stringify({ observedAt: new Date().toISOString(), scope: 'structured synthetic Ising chains',
  exact: 'linear-time dynamic programming', heuristic: 'classical simulated annealing, three fixed seeds',
  node: process.version, peakRssKiBSharedProcess: process.resourceUsage().maxRSS, instances }, null, 2));
