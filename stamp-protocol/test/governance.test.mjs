import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Worker } from 'node:worker_threads';
import { createGovernance, GovernanceError } from '../src/governance.mjs';

const members = ['alice', 'bob', 'carol'];
const proposal = { id: 'fee-01', actor: 'alice', title: 'Review fees', description: 'Evaluate costs.', deadline: 200 };

function setup(t) {
  let currentTime = 100;
  const engine = createGovernance({ members, quorum: 2, clock: () => currentTime });
  t.after(() => engine.close());
  return { engine, setTime(time) { currentTime = time; } };
}

test('governance requires membership and exactly one ballot per voter', (t) => {
  const { engine } = setup(t);
  assert.throws(() => engine.propose({ ...proposal, actor: 'mallory' }), /ineligible/);
  assert.throws(() => engine.propose({ ...proposal, title: '   ' }), /title/);
  assert.throws(() => engine.propose({ ...proposal, id: '\ninvalid' }), /identifier/);
  assert.throws(() => engine.propose({ ...proposal, deadline: 100 }), /future/);
  engine.propose(proposal);
  assert.throws(() => engine.propose(proposal), /duplicate/);
  assert.throws(() => engine.vote({ id: proposal.id, actor: 'mallory', choice: 'yes' }), /ineligible/);
  assert.throws(() => engine.vote({ id: proposal.id, actor: 'bob', choice: 'other' }), /ballot/);
  engine.vote({ id: proposal.id, actor: 'bob', choice: 'yes' });
  assert.throws(() => engine.vote({ id: proposal.id, actor: 'bob', choice: 'no' }), /duplicate/);
  assert.deepEqual(engine.get(proposal.id).counts, { yes: 1, no: 0, abstain: 0 });
});

test('deadline, quorum, ties, and abstentions determine outcomes', (t) => {
  const { engine, setTime } = setup(t);
  for (const id of ['approved', 'tie', 'no-quorum', 'no-decision']) engine.propose({ ...proposal, id });
  engine.vote({ id: 'approved', actor: 'alice', choice: 'yes' });
  engine.vote({ id: 'approved', actor: 'bob', choice: 'abstain' });
  engine.vote({ id: 'tie', actor: 'alice', choice: 'yes' });
  engine.vote({ id: 'tie', actor: 'bob', choice: 'no' });
  engine.vote({ id: 'no-quorum', actor: 'alice', choice: 'yes' });
  engine.vote({ id: 'no-decision', actor: 'alice', choice: 'abstain' });
  engine.vote({ id: 'no-decision', actor: 'bob', choice: 'abstain' });
  assert.ok(engine.list().every(({ state }) => state === 'open'));
  setTime(200);
  assert.throws(() => engine.vote({ id: 'no-quorum', actor: 'bob', choice: 'yes' }), /closed/);
  setTime(190);
  assert.deepEqual(engine.list().map(({ id, state }) => [id, state]), [
    ['no-decision', 'rejected'], ['no-quorum', 'rejected'], ['tie', 'rejected'], ['approved', 'approved'],
  ]);
});

test('governance preserves votes, observed time, and policy across database connections', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'qstamp-governance-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const databasePath = join(directory, 'governance.sqlite');
  const config = { databasePath, members, quorum: 2 };
  const first = createGovernance({ ...config, clock: () => 100 });
  try {
    first.propose(proposal);
    first.vote({ id: proposal.id, actor: 'alice', choice: 'yes' });
  } finally {
    first.close();
  }
  const second = createGovernance({ ...config, clock: () => 200 });
  try {
    assert.throws(() => second.vote({ id: proposal.id, actor: 'bob', choice: 'yes' }), /closed/);
    assert.equal(second.get(proposal.id).counts.yes, 1);
    assert.equal(second.get('missing'), null);
  } finally {
    second.close();
  }
  const third = createGovernance({ ...config, clock: () => 120 });
  try {
    assert.equal(third.get(proposal.id).state, 'rejected');
    assert.throws(() => createGovernance({ ...config, quorum: 1 }), /policy mismatch/);
  } finally {
    third.close();
  }
});


test('concurrent connections commit at most one ballot per member', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'qstamp-governance-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const databasePath = join(directory, 'governance.sqlite');
  const config = { databasePath, members, quorum: 2 };
  const engine = createGovernance({ ...config, clock: () => 100 });
  t.after(() => engine.close());
  engine.propose(proposal);
  const moduleUrl = new URL('../src/governance.mjs', import.meta.url).href;

  function cast(choice) {
    return new Promise((resolve, reject) => {
      const worker = new Worker(`
        const { parentPort, workerData } = require('node:worker_threads');
        async function run() {
          const { createGovernance } = await import(workerData.moduleUrl);
          const instance = createGovernance({ ...workerData.config, clock: () => 100 });
          try {
            instance.vote(workerData.ballot);
            parentPort.postMessage('committed');
          } catch (error) {
            parentPort.postMessage(error.message);
          } finally {
            instance.close();
          }
        }
        run().catch((error) => { throw error; });
      `, {
        eval: true,
        workerData: { moduleUrl, config, ballot: { id: proposal.id, actor: 'alice', choice } },
      });
      worker.once('message', resolve);
      worker.once('error', reject);
      worker.once('exit', (code) => {
        if (code !== 0) reject(new Error(`governance worker exited with code ${code}`));
      });
    });
  }

  assert.deepEqual((await Promise.all([cast('yes'), cast('no')])).sort(), [
    'committed', 'duplicate governance ballot',
  ]);
  const { yes, no } = engine.get(proposal.id).counts;
  assert.equal(yes + no, 1);
});


test('governance distinguishes client errors and lists the 100 most recent proposals', (t) => {
  const engine = createGovernance({ members: ['_alice', '-bob'], quorum: 2, clock: () => 100 });
  t.after(() => engine.close());
  for (let index = 0; index < 101; index++) {
    engine.propose({ ...proposal, id: `proposal-${index}`, actor: '_alice' });
  }
  const proposals = engine.list();
  assert.equal(proposals.length, 100);
  assert.equal(proposals[0].id, 'proposal-100');
  assert.equal(proposals.at(-1).id, 'proposal-1');
  assert.equal(engine.get('proposal-0').actor, '_alice');
  assert.throws(() => engine.vote({ id: 'proposal-1\n', actor: '-bob', choice: 'yes' }), GovernanceError);
  engine.vote({ id: 'proposal-1', actor: '-bob', choice: 'no' });
  assert.throws(() => engine.vote({ id: 'proposal-1', actor: '-bob', choice: 'no' }), GovernanceError);
  assert.throws(() => createGovernance({ members: ['alice'], quorum: 2 }), TypeError);
});
