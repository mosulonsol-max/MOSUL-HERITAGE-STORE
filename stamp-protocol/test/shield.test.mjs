import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { openShield } from '../src/shield.mjs';

test('failed authentication is throttled and audited without storing addresses', () => {
  let now = 1000;
  const shield = openShield(':memory:', { clock: () => now });
  try {
    for (let attempt = 0; attempt < 20; attempt++) assert.equal(shield.limiter('example-peer', true), 0);
    assert.equal(shield.limiter('example-peer', true), 60);
    assert.equal(shield.limiter('another-peer', true), 0);
    assert.equal(shield.snapshot().events[0].category, 'authentication-threshold');
    assert.equal(shield.snapshot().events[0].actor, null);
    now += 60_000;
    assert.equal(shield.limiter('example-peer', true), 0);
  } finally {
    shield.close();
  }
});

test('operator backup verifies an incident hold, journal and no-overwrite recovery', t => {
  const folder = mkdtempSync(join(tmpdir(), 'qstamp-shield-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const source = join(folder, 'live.sqlite');
  const target = join(folder, 'backup.sqlite');
  const shield = openShield(source);
  try {
    shield.setHold('operator', true);
    const script = fileURLToPath(new URL('../scripts/shield-backup.mjs', import.meta.url));
    const cli = () => execFileSync(process.execPath, [script, source, target], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    assert.equal(JSON.parse(cli()).integrity, 'verified');
    assert.throws(cli, /EEXIST/);
    assert.equal(statSync(target).mode & 0o777, 0o600);
    const restored = openShield(target);
    try {
      assert.equal(restored.held(), true);
      assert.equal(restored.snapshot().events[0].category, 'incident-hold');
    } finally {
      restored.close();
    }
  } finally {
    shield.close();
  }
});
