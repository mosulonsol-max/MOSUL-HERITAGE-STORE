import { DatabaseSync } from 'node:sqlite';

const AUDIT_RETENTION = 1000;

function validateLimit(limit) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw new RangeError('invalid risk history limit');
  }
}

export function createMemoryRiskStore(initial) {
  let saved = initial;
  const events = [];
  return {
    read: () => saved,
    update(transition) {
      const { state, result, event } = transition(saved);
      saved = state;
      if (event) {
        events.unshift({ ...event, at: new Date().toISOString() });
        if (events.length > AUDIT_RETENTION) events.pop();
      }
      return result;
    },
    history(limit) {
      validateLimit(limit);
      return structuredClone(events.slice(0, limit));
    },
    close() {},
  };
}

export function createSqliteRiskStore(databasePath, initial, validateState) {
  const db = new DatabaseSync(databasePath);
  try {
    db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS qstamp_risk_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        document TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS qstamp_risk_audit (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        recorded_at TEXT NOT NULL,
        document TEXT NOT NULL
      ) STRICT;
    `);
    db.prepare('INSERT OR IGNORE INTO qstamp_risk_state VALUES (1, ?)').run(JSON.stringify(initial));
    const select = db.prepare('SELECT document FROM qstamp_risk_state WHERE id = 1');
    const write = db.prepare('UPDATE qstamp_risk_state SET document = ? WHERE id = 1');
    const insertAudit = db.prepare('INSERT INTO qstamp_risk_audit (recorded_at, document) VALUES (?, ?)');
    const trimAudit = db.prepare('DELETE FROM qstamp_risk_audit WHERE id <= ?');
    const selectAudit = db.prepare('SELECT recorded_at, document FROM qstamp_risk_audit ORDER BY id DESC LIMIT ?');
    const read = () => validateState(JSON.parse(select.get().document));
    read();

    return {
      read,
      update(transition) {
        db.exec('BEGIN IMMEDIATE');
        try {
          const before = read();
          const { state, result, event } = transition(before);
          if (state !== before) write.run(JSON.stringify(state));
          if (event) {
            const inserted = insertAudit.run(new Date().toISOString(), JSON.stringify(event));
            trimAudit.run(inserted.lastInsertRowid - AUDIT_RETENTION);
          }
          db.exec('COMMIT');
          return result;
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
      },
      history(limit) {
        validateLimit(limit);
        return selectAudit.all(limit).map(({ recorded_at, document }) => ({
          ...JSON.parse(document), at: recorded_at,
        }));
      },
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
