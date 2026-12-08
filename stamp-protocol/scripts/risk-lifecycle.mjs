import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRiskEngine } from '../src/risk.mjs';

const MAX_DATASET_BYTES = 8 * 1024 * 1024;

function readDataset(path) {
  const descriptor = openSync(path, 'r');
  try {
    const info = fstatSync(descriptor);
    if (!info.isFile() || info.size < 2 || info.size > MAX_DATASET_BYTES) {
      throw new RangeError('risk input must be a regular JSON file within the size limit');
    }
    const bytes = Buffer.alloc(info.size + 1);
    let length = 0;
    while (length < bytes.length) {
      const count = readSync(descriptor, bytes, length, bytes.length - length, null);
      if (!count) break;
      length += count;
    }
    if (length !== info.size) throw new Error('risk input changed while reading');
    return JSON.parse(bytes.toString('utf8', 0, length));
  } finally {
    closeSync(descriptor);
  }
}

function main([command, databasePath, ...inputs]) {
  const arity = { status: 0, history: 0, evaluate: 1, retrain: 2, rollback: 0 };
  if (!databasePath || databasePath === ':memory:' || databasePath.startsWith('file:') ||
      !Object.hasOwn(arity, command) ||
      inputs.length !== arity[command]) {
    throw new Error('usage: risk-lifecycle.mjs status|history|rollback DB or evaluate DB OBSERVATIONS.json or retrain DB TRAINING.json VALIDATION.json');
  }
  const engine = createRiskEngine({ databasePath: resolve(databasePath) });
  try {
    let result;
    switch (command) {
      case 'status':
        result = engine.status();
        break;
      case 'history':
        result = engine.history();
        break;
      case 'rollback':
        result = { rolledBack: engine.rollback(), ...engine.status() };
        break;
      case 'evaluate':
        result = engine.evaluate(readDataset(inputs[0]));
        break;
      case 'retrain':
        result = engine.retrain({ training: readDataset(inputs[0]), validation: readDataset(inputs[1]) });
        break;
    }
    process.stdout.write(JSON.stringify(result) + '\n');
  } finally {
    engine.close();
  }
}

try {
  main(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`Risk lifecycle failed: ${error.name}\n`);
  if (error.name !== 'SyntaxError') process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}
