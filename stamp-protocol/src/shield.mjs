import { DatabaseSync } from 'node:sqlite';

export function openShield(path, { clock = Date.now } = {}) {
  const db = new DatabaseSync(path, { timeout: 5000 });
  db.exec(`
    CREATE TABLE IF NOT EXISTS shield_state (
      id INTEGER PRIMARY KEY CHECK(id = 1), held INTEGER NOT NULL CHECK(held IN (0, 1))
    ) STRICT;
    INSERT OR IGNORE INTO shield_state VALUES (1, 0);
    CREATE TABLE IF NOT EXISTS shield_events (
      id INTEGER PRIMARY KEY, occurred INTEGER NOT NULL, category TEXT NOT NULL, actor TEXT
    ) STRICT;
  `);
  const read = db.prepare('SELECT held FROM shield_state WHERE id = 1');
  const write = db.prepare('UPDATE shield_state SET held = ? WHERE id = 1');
  const record = db.prepare('INSERT INTO shield_events(occurred,category,actor) VALUES (?,?,?)');
  const history = db.prepare('SELECT id,occurred,category,actor FROM shield_events ORDER BY id DESC LIMIT 50');
  const attempts = new Map();
  const interval = 60_000;
  function limiter(peer, rejected) {
    const now = clock();
    if (attempts.size >= 1024 || !attempts.has(peer)) {
      for (const [key, entry] of attempts) if (entry.until <= now) attempts.delete(key);
    }
    const bucket = attempts.get(peer);
    if (!bucket && attempts.size >= 1024) return interval / 1000;
    if (!bucket || bucket.until <= now) {
      if (rejected) attempts.set(peer, { until: now + interval, count: 1 });
      return 0;
    }
    if (bucket.count >= 20) return Math.max(1, Math.ceil((bucket.until - now) / 1000));
    if (rejected && ++bucket.count === 20) record.run(now, 'authentication-threshold', null);
    return 0;
  }
  function setHold(actor, held) {
    db.exec('BEGIN IMMEDIATE');
    try {
      if (Boolean(read.get().held) !== held) {
        write.run(Number(held));
        record.run(clock(), held ? 'incident-hold' : 'incident-release', actor);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  return {
    setHold, limiter,
    held: () => Boolean(read.get().held),
    snapshot: () => ({ held: Boolean(read.get().held), events: history.all() }),
    close: () => db.close(),
  };
}
