import { createMemoryRiskStore, createSqliteRiskStore } from './risk-store.mjs';

export const RISK_FEATURES = Object.freeze([
  'amountAnomaly',
  'transactionVelocity',
  'authenticationAnomaly',
  'policyViolations',
]);

const BASELINE = Object.freeze({ bias: -4, weights: Object.freeze([2, 2, 3, 4]) });
const MAX_OBSERVATIONS = 10_000;
const MINIMUM_CLASS_SIZE = 20;
const THRESHOLD = 0.5;
const MINIMUM_PRECISION = 0.85;
const MINIMUM_RECALL = 0.85;

function vectorize(signals) {
  return RISK_FEATURES.map((feature) => {
    const value = Object.hasOwn(signals ?? {}, feature) ? signals[feature] : NaN;
    if (!Number.isFinite(value) || value < 0 || value > 1) {
      throw new TypeError(`invalid risk signal ${feature}`);
    }
    return value;
  });
}

function probability({ bias, weights }, vector) {
  const logit = weights.reduce((total, weight, index) => total + weight * vector[index], bias);
  return 1 / (1 + Math.exp(-logit));
}

function readObservations(observations) {
  if (!Array.isArray(observations) || observations.length === 0 || observations.length > MAX_OBSERVATIONS) {
    throw new TypeError('invalid number of risk observations');
  }
  const ids = new Set();
  const vectors = observations.map(({ id, group, signals, risky } = {}) => {
    if (typeof id !== 'string' || !id.trim() || id.length > 128 || ids.has(id) ||
        typeof group !== 'string' || !group.trim() || group.length > 128 || typeof risky !== 'boolean') {
      throw new TypeError('invalid or duplicate risk observation');
    }
    ids.add(id);
    return { id, group, vector: vectorize(signals), risky };
  });
  return vectors;
}

function measure(model, observations) {
  const counts = { truePositives: 0, falsePositives: 0, falseNegatives: 0, trueNegatives: 0 };
  let squaredError = 0;
  for (const { vector, risky } of observations) {
    const prediction = probability(model, vector);
    const flagged = prediction >= THRESHOLD;
    const key = risky
      ? (flagged ? 'truePositives' : 'falseNegatives')
      : (flagged ? 'falsePositives' : 'trueNegatives');
    counts[key]++;
    squaredError += (prediction - Number(risky)) ** 2;
  }
  const { truePositives, falsePositives, falseNegatives, trueNegatives } = counts;
  return Object.freeze({
    ...counts,
    count: observations.length,
    precision: truePositives / (truePositives + falsePositives || 1),
    recall: truePositives / (truePositives + falseNegatives || 1),
    specificity: trueNegatives / (trueNegatives + falsePositives || 1),
    brierScore: squaredError / observations.length,
  });
}

function checkClassSize(observations) {
  const positiveCount = observations.filter(({ risky }) => risky).length;
  if (Math.min(positiveCount, observations.length - positiveCount) < MINIMUM_CLASS_SIZE) {
    throw new RangeError('insufficient risk observations per class');
  }
}

function train(observations) {
  const weights = [...BASELINE.weights];
  const model = { bias: BASELINE.bias, weights };
  for (let epoch = 0; epoch < 100; epoch++) {
    let biasGradient = 0;
    const gradients = weights.map(() => 0);
    for (const { vector, risky } of observations) {
      const residual = probability(model, vector) - Number(risky);
      biasGradient += residual;
      vector.forEach((value, index) => { gradients[index] += value * residual; });
    }
    model.bias -= 0.5 * biasGradient / observations.length;
    weights.forEach((weight, index) => {
      weights[index] = Math.max(0, weight - 0.5 * gradients[index] / observations.length);
    });
  }
  return Object.freeze({ bias: model.bias, weights: Object.freeze(weights) });
}

function validRevision(value) {
  const { revision, model } = value ?? {};
  return Number.isSafeInteger(revision) && revision >= 0 && Number.isFinite(model?.bias) &&
    Math.abs(model.bias) <= 54 && Array.isArray(model.weights) &&
    model.weights.length === RISK_FEATURES.length &&
    model.weights.every((weight) => Number.isFinite(weight) && weight >= 0 && weight <= 54);
}

function validateState(state) {
  const { active, previous, nextRevision, version } = state ?? {};
  if (version !== 1 || !validRevision(active) || !Number.isSafeInteger(nextRevision) ||
      nextRevision <= active.revision || (previous !== null &&
      (!validRevision(previous) || previous.revision >= active.revision))) {
    throw new Error('invalid persisted risk model state');
  }
  return state;
}

export function createRiskEngine({ databasePath } = {}) {
  const initial = { version: 1, active: { revision: 0, model: BASELINE }, previous: null, nextRevision: 1 };
  const store = databasePath === undefined ? createMemoryRiskStore(initial)
    : createSqliteRiskStore(databasePath, initial, validateState);

  return Object.freeze({
    score(signals) {
      const { active } = store.read();
      const score = probability(active.model, vectorize(signals));
      return Object.freeze({ score, flagged: score >= THRESHOLD, revision: active.revision });
    },
    evaluate(observations) {
      return measure(store.read().active.model, readObservations(observations));
    },
    retrain({ training, validation }) {
      const trainSet = readObservations(training);
      const validationSet = readObservations(validation);
      checkClassSize(trainSet);
      checkClassSize(validationSet);
      const trainingIds = new Set(trainSet.map(({ id }) => id));
      const trainingGroups = new Set(trainSet.map(({ group }) => group));
      if (validationSet.some(({ id, group }) => trainingIds.has(id) || trainingGroups.has(group))) {
        throw new RangeError('training and validation overlap');
      }
      const candidate = train(trainSet);
      const results = measure(candidate, validationSet);
      return store.update((state) => {
        const { active, nextRevision } = state;
        const incumbent = measure(active.model, validationSet);
        const accepted = results.precision >= Math.max(MINIMUM_PRECISION, incumbent.precision) &&
          results.recall >= Math.max(MINIMUM_RECALL, incumbent.recall) &&
          results.specificity >= incumbent.specificity &&
          results.brierScore < incumbent.brierScore;
        const revision = accepted ? nextRevision : active.revision;
        const result = Object.freeze({ accepted, incumbent, candidate: results, revision });
        const event = {
          type: accepted ? 'promoted' : 'rejected', revision, incumbentRevision: active.revision,
          incumbent, candidate: results,
        };
        if (!accepted) return { state, result, event };
        if (!Number.isSafeInteger(nextRevision + 1)) throw new RangeError('risk model revision exhausted');
        const promoted = { ...state, active: { revision, model: candidate }, previous: active,
          nextRevision: nextRevision + 1 };
        return { state: promoted, result, event };
      });
    },
    rollback() {
      return store.update((state) => {
        const { active, previous } = state;
        if (!previous) return { state, result: false };
        return {
          state: { ...state, active: previous, previous: null },
          result: true,
          event: { type: 'rolled-back', revision: previous.revision, incumbentRevision: active.revision },
        };
      });
    },
    status() {
      const { active, previous } = store.read();
      return Object.freeze({ revision: active.revision, canRollback: Boolean(previous), advisory: true });
    },
    history(limit = 20) {
      return store.history(limit);
    },
    close() {
      store.close();
    },
  });
}
