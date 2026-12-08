import { DatabaseSync } from 'node:sqlite';

const ID_PATTERN = /^[a-zA-Z0-9_-][a-zA-Z0-9_.:-]{0,127}$/;
const CHOICES = ['yes', 'no', 'abstain'];

export class GovernanceError extends Error {}

function isId(value) {
  return typeof value === 'string' && value === value.trim() && ID_PATTERN.test(value);
}

function isTimestamp(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function requireId(value) {
  if (!isId(value)) throw new GovernanceError('invalid governance identifier');
  return value;
}

function requireText(value, maximum, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum || value.includes('\0')) {
    throw new GovernanceError(`invalid proposal ${label}`);
  }
  return value.trim();
}

export function createGovernance({
  databasePath = ':memory:',
  database,
  members,
  quorum,
  approvalBps = 5001,
  clock = Date.now,
}) {
  if (!Array.isArray(members) || members.length === 0 || members.length > 10_000) {
    throw new TypeError('invalid governance member list');
  }
  const eligible = new Set(members);
  if (![...eligible].every(isId) || eligible.size !== members.length ||
      !Number.isSafeInteger(quorum) || quorum < 1 || quorum > eligible.size ||
      !Number.isSafeInteger(approvalBps) || approvalBps < 5001 || approvalBps > 10_000 ||
      typeof clock !== 'function') {
    throw new TypeError('invalid governance policy');
  }
  const policy = JSON.stringify({ members: [...eligible].sort(), quorum, approvalBps });
  const db = database ?? new DatabaseSync(databasePath);
  try {
    if (!database) db.exec('PRAGMA busy_timeout = 5000');
    db.exec(`
      CREATE TABLE IF NOT EXISTS qstamp_governance_policy (
        id INTEGER PRIMARY KEY CHECK(id = 1),
        configuration TEXT NOT NULL,
        last_observed INTEGER NOT NULL DEFAULT 0
      ) STRICT;
      CREATE TABLE IF NOT EXISTS qstamp_governance_proposals (
        id TEXT PRIMARY KEY,
        actor TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        deadline INTEGER NOT NULL CHECK(deadline > created_at)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS qstamp_governance_ballots (
        proposal TEXT NOT NULL REFERENCES qstamp_governance_proposals(id),
        actor TEXT NOT NULL,
        choice TEXT NOT NULL CHECK(choice IN ('yes', 'no', 'abstain')),
        PRIMARY KEY(proposal, actor)
      ) STRICT;
    `);
    db.prepare('INSERT OR IGNORE INTO qstamp_governance_policy (id, configuration) VALUES (1, ?)').run(policy);
    const storedPolicy = db.prepare('SELECT configuration FROM qstamp_governance_policy WHERE id = 1').get();
    if (storedPolicy.configuration !== policy) throw new Error('governance policy mismatch');
  } catch (error) {
    if (!database) db.close();
    throw error;
  }

  const observeTime = db.prepare(`
    UPDATE qstamp_governance_policy SET last_observed = MAX(last_observed, ?) WHERE id = 1
    RETURNING last_observed
  `);
  const proposalById = db.prepare('SELECT * FROM qstamp_governance_proposals WHERE id = ?');
  const proposals = db.prepare('SELECT * FROM qstamp_governance_proposals ORDER BY created_at DESC, rowid DESC LIMIT 100');
  const ballotCounts = db.prepare('SELECT choice, COUNT(*) AS quantity FROM qstamp_governance_ballots WHERE proposal = ? GROUP BY choice');
  const insertProposal = db.prepare(`
    INSERT OR IGNORE INTO qstamp_governance_proposals (id, actor, title, description, created_at, deadline)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const insertBallot = db.prepare('INSERT OR IGNORE INTO qstamp_governance_ballots VALUES (?, ?, ?)');
  function now() {
    const time = clock();
    if (!isTimestamp(time)) throw new TypeError('invalid governance clock timestamp');
    return observeTime.get(time).last_observed;
  }

  function member(actor) {
    requireId(actor);
    if (!eligible.has(actor)) throw new GovernanceError('ineligible governance member');
    return actor;
  }

  function describe(proposal, time) {
    const counts = { yes: 0, no: 0, abstain: 0 };
    for (const { choice, quantity } of ballotCounts.all(proposal.id)) counts[choice] = quantity;
    const cast = counts.yes + counts.no + counts.abstain;
    const decisive = counts.yes + counts.no;
    const approved = cast >= quorum && decisive > 0 && counts.yes * 10_000 >= decisive * approvalBps;
    return {
      id: proposal.id,
      actor: proposal.actor,
      title: proposal.title,
      description: proposal.description,
      createdAt: proposal.created_at,
      deadline: proposal.deadline,
      quorum,
      approvalBps,
      counts,
      state: time < proposal.deadline ? 'open' : approved ? 'approved' : 'rejected',
    };
  }

  function atomic(operation) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = operation();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  return Object.freeze({
    propose(input) {
      if (!input || typeof input !== 'object') throw new GovernanceError('invalid governance proposal');
      const { id, actor, title, description, deadline } = input;
      requireId(id);
      member(actor);
      const safeTitle = requireText(title, 120, 'title');
      const safeDescription = requireText(description, 2000, 'description');
      if (!isTimestamp(deadline)) throw new GovernanceError('invalid governance deadline');
      return atomic(() => {
        const time = now();
        if (deadline <= time) throw new GovernanceError('proposal deadline must be in the future');
        if (insertProposal.run(id, actor, safeTitle, safeDescription, time, deadline).changes !== 1) {
          throw new GovernanceError('duplicate governance proposal');
        }
        return describe(proposalById.get(id), time);
      });
    },
    vote(input) {
      if (!input || typeof input !== 'object') throw new GovernanceError('invalid governance ballot');
      const { id, actor, choice } = input;
      requireId(id);
      member(actor);
      if (!CHOICES.includes(choice)) throw new GovernanceError('invalid governance ballot');
      const outcome = atomic(() => {
        const time = now();
        const proposal = proposalById.get(id);
        if (!proposal) return { error: 'governance proposal not found' };
        if (time >= proposal.deadline) return { error: 'governance proposal closed' };
        if (insertBallot.run(id, actor, choice).changes !== 1) return { error: 'duplicate governance ballot' };
        return describe(proposal, time);
      });
      if (outcome.error) throw new GovernanceError(outcome.error);
      return outcome;
    },
    get(id) {
      requireId(id);
      return atomic(() => {
        const time = now();
        const proposal = proposalById.get(id);
        return proposal ? describe(proposal, time) : null;
      });
    },
    list() {
      return atomic(() => {
        const time = now();
        return proposals.all().map((proposal) => describe(proposal, time));
      });
    },
    close() {
      if (!database) db.close();
    },
  });
}
