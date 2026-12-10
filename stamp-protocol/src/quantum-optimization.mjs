import assert from 'node:assert/strict';

export function enumerate(problem) {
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

export function qubitMixer(real, imaginary, wire, beta) {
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

export function probabilities(states, wires, gamma, beta) {
  const amplitude = 1 / Math.sqrt(states.length);
  const real = states.map(({ energy }) => amplitude * Math.cos(-gamma * energy));
  const imaginary = states.map(({ energy }) => amplitude * Math.sin(-gamma * energy));
  for (let wire = 0; wire < wires; wire++) qubitMixer(real, imaginary, wire, beta);
  const distribution = real.map((part, index) => part ** 2 + imaginary[index] ** 2);
  assert.ok(Math.abs(distribution.reduce((a, b) => a + b) - 1) < 1e-12);
  return distribution;
}

export function gridSearch(states, wires) {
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
