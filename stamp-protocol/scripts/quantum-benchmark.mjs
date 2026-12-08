import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const portfolios = [
  {
    id: 'four-assets',
    pick: 2,
    budget: 7,
    gain: [9, 8, 6, 5],
    cost: [5, 4, 3, 2],
    risks: [[0, 1, 5], [0, 2, 1], [1, 3, 2]],
  },
  {
    id: 'six-assets',
    pick: 3,
    budget: 10,
    gain: [9, 10, 8, 7, 6, 3],
    cost: [4, 5, 4, 2, 3, 1],
    risks: [[0, 1, 2], [0, 2, 3], [1, 3, 4], [2, 4, 2]],
  },
  {
    id: 'eight-assets',
    pick: 3,
    budget: 12,
    gain: [12, 11, 8, 10, 10, 5, 8, 6],
    cost: [6, 5, 2, 5, 4, 4, 3, 2],
    risks: [[0, 1, 4], [0, 2, 5], [0, 7, 2], [1, 4, 6], [3, 4, 1], [4, 6, 4], [5, 6, 2]],
  },
];

function enumerate(problem) {
  const { gain, cost, risks, pick, budget } = problem;
  const span = gain.reduce((a, b) => a + b, 0) + risks.reduce((sum, [, , risk]) => sum + risk, 0) + 1;
  return Array.from({ length: 2 ** gain.length }, (_, mask) => {
    const selection = gain.flatMap((_, index) => (mask & (1 << index)) !== 0 ? [index] : []);
    const expense = selection.reduce((sum, index) => sum + cost[index], 0);
    let utility = selection.reduce((sum, index) => sum + gain[index], 0);
    for (const [left, right, risk] of risks) {
      if (selection.includes(left) && selection.includes(right)) utility -= risk;
    }
    const countViolation = Math.abs(pick - selection.length);
    const budgetViolation = Math.max(expense - budget, 0);
    return {
      selection,
      utility,
      feasible: countViolation === 0 && budgetViolation === 0,
      energy: (countViolation ** 2 + budgetViolation ** 2) - utility / span,
    };
  });
}

function qubitMixer(real, imaginary, wire, beta) {
  const bit = 1 << wire;
  const cosine = Math.cos(beta);
  const sine = Math.sin(beta);
  for (let base = 0; base < real.length; base += 2 * bit) {
    for (let left = base; left < base + bit; left++) {
      const right = left + bit;
      const leftReal = real[left];
      const leftImaginary = imaginary[left];
      const rightReal = real[right];
      const rightImaginary = imaginary[right];
      real[left] = cosine * leftReal + sine * rightImaginary;
      imaginary[left] = cosine * leftImaginary - sine * rightReal;
      real[right] = cosine * rightReal + sine * leftImaginary;
      imaginary[right] = cosine * rightImaginary - sine * leftReal;
    }
  }
}

function probabilities(states, wires, gamma, beta) {
  const amplitude = 1 / Math.sqrt(states.length);
  const real = states.map(({ energy }) => amplitude * Math.cos(-gamma * energy));
  const imaginary = states.map(({ energy }) => amplitude * Math.sin(-gamma * energy));
  for (let wire = 0; wire < wires; wire++) qubitMixer(real, imaginary, wire, beta);
  const distribution = real.map((part, index) => part ** 2 + imaginary[index] ** 2);
  assert.ok(Math.abs(distribution.reduce((a, b) => a + b) - 1) < 1e-12);
  return distribution;
}

function gridSearch(states, wires) {
  const gammaSteps = 32;
  const betaSteps = 16;
  let best;
  for (let g = 0; g < gammaSteps; g++) {
    for (let b = 0; b < betaSteps; b++) {
      const gamma = 2 * Math.PI * g / gammaSteps;
      const beta = Math.PI * b / betaSteps;
      const distribution = probabilities(states, wires, gamma, beta);
      const energy = distribution.reduce((sum, p, index) => sum + p * states[index].energy, 0);
      if (!best || energy < best.energy - 1e-12) {
        best = { gamma, beta, distribution, energy };
      }
    }
  }
  return { ...best, parameterPairs: gammaSteps * betaSteps };
}

const round = (value) => Number(value.toFixed(9));

function benchmark(problem) {
  const states = enumerate(problem);
  const uniform = probabilities(states, problem.gain.length, 0, 0.371);
  assert.ok(uniform.every((p) => Math.abs(p - 1 / states.length) < 1e-12));
  const feasible = states.filter((state) => state.feasible);
  assert.ok(feasible.length > 0);
  // Every infeasible state receives at least one penalty unit and loses to any feasible state.
  assert.ok(Math.min(...states.filter((state) => !state.feasible).map((state) => state.energy)) >
    Math.max(...feasible.map((state) => state.energy)));
  const optimum = Math.max(...feasible.map((state) => state.utility));
  const optimal = feasible.filter((state) => state.utility === optimum);
  const simulation = gridSearch(states, problem.gain.length);
  let feasibleMass = 0;
  let optimalMass = 0;
  let mostLikelyFeasible;
  for (const [index, state] of states.entries()) {
    if (!state.feasible) continue;
    const p = simulation.distribution[index];
    feasibleMass += p;
    if (state.utility === optimum) optimalMass += p;
    if (!mostLikelyFeasible || p > mostLikelyFeasible.p + 1e-12) {
      mostLikelyFeasible = { p, state };
    }
  }
  return {
    problem,
    exact: {
      statesEnumerated: states.length,
      feasible: feasible.length,
      optimum,
      selections: optimal.map((state) => state.selection),
    },
    uniformBaseline: {
      feasibleProbability: round(feasible.length / states.length),
      optimalProbability: round(optimal.length / states.length),
    },
    stateVector: {
      layers: 1,
      parameterPairs: simulation.parameterPairs,
      gamma: round(simulation.gamma),
      beta: round(simulation.beta),
      expectedEnergy: round(simulation.energy),
      feasibleProbability: round(feasibleMass),
      optimalProbability: round(optimalMass),
      mostLikelyFeasibleSelection: mostLikelyFeasible.state.selection,
      mostLikelyFeasibleUtility: mostLikelyFeasible.state.utility,
    },
  };
}

// Verify the mixer on a single basis state before running portfolio experiments.
const real = [1, 0];
const imaginary = [0, 0];
qubitMixer(real, imaginary, 0, Math.PI / 4);
assert.ok(Math.abs(real[0] - Math.SQRT1_2) < 1e-12);
assert.ok(Math.abs(imaginary[1] + Math.SQRT1_2) < 1e-12);

const evidence = {
  reference: 'Farhi, Goldstone and Gutmann, A Quantum Approximate Optimization Algorithm (2014), https://arxiv.org/abs/1411.4028',
  reproduce: 'node scripts/quantum-benchmark.mjs --verify',
  description: 'Synthetic utility and risk inputs. Output probabilities are computed analytically by a classical state-vector simulation with one QAOA layer.',
  tuning: 'Fixed angle grid minimizes expected penalized energy. An independently scored exhaustive optimum and uniform baseline evaluate the resulting distribution.',
  limits: 'Small noiseless examples only. Exact enumeration returns the optimum deterministically. No quantum hardware, runtime comparison, financial recommendation, or evidence of quantum advantage.',
  results: portfolios.map(benchmark),
};
const output = JSON.stringify(evidence, null, 2) + '\n';
if (process.argv.includes('--verify')) {
  assert.equal(output, readFileSync(new URL('../evidence/quantum-benchmark.json', import.meta.url), 'utf8'));
}
process.stdout.write(output);
