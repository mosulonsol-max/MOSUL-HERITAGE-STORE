import { performance } from 'node:perf_hooks';
import { enumerate, gridSearch } from './quantum-optimization.mjs';

export function planFollowups({ gain, cost, risks, pick, budget }) {
  const bounded = scores => Array.isArray(scores) && scores.every(score => Number.isSafeInteger(score) && score >= 0 && score <= 1000);
  if (!bounded(gain) || !bounded(cost) || gain.length !== cost.length || gain.length < 2 || gain.length > 8 ||
      !bounded([pick, budget]) || pick < 1 || pick > gain.length ||
      !Array.isArray(risks) || risks.length > 28 ||
      !risks.every(risk => bounded(risk) && risk.length === 3 && risk[0] < risk[1] && risk[1] < gain.length)) {
    throw Error('Invalid bounded follow-up model');
  }
  const start = performance.now();
  const states = enumerate({ gain, cost, risks, pick, budget });
  const exact = states.filter(state => state.feasible)
    .reduce((best, state) => best === null || state.utility > best.utility ? state : best, null);
  const classicalMs = performance.now() - start;
  if (!exact) return { decision: null, exact: null, simulated: null, classicalMs };
  const simulationStart = performance.now();
  const simulation = gridSearch(states, gain.length);
  const bestIndex = simulation.distribution.reduce((best, probability, index) =>
    states[index].feasible && (best < 0 || probability > simulation.distribution[best] + 1e-12) ? index : best, -1);
  const simulated = states[bestIndex];
  const simulationMs = performance.now() - simulationStart;
  return { decision: exact.selection, exact, simulated, classicalMs, simulationMs,
    optimalMass: simulation.distribution.reduce((sum, probability, index) =>
      sum + (states[index].feasible && states[index].utility === exact.utility ? probability : 0), 0),
    candidateCount: states.length, parameterPairs: simulation.parameterPairs };
}
