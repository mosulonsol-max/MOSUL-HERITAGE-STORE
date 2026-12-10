import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { ArchiveUnavailable, restoreFromArchive } from '../src/aqic-archive.mjs';
import { restoreFromGitHub } from '../src/aqic-github-checkout.mjs';
import { parseArgs } from 'node:util';

const repository = 'https://github.com/mosulonsol-max/MOSUL-HERITAGE-STORE';
const { values, positionals } = parseArgs({ options: {
  cache: { type: 'string' }, 'cache-only': { type: 'boolean' }, 'api-only': { type: 'boolean' }, 'archive-only': { type: 'boolean' },
  'empty-npm-cache': { type: 'boolean' }, output: { type: 'string' },
}, allowPositionals: true });
const [commit, subtree] = positionals;
const sha = /^[0-9a-f]{40}$/;
if (positionals.length !== 2 || !sha.test(commit) || !sha.test(subtree) || !values.output ||
    (values['cache-only'] && !values.cache) ||
    [values['cache-only'], values['api-only'], values['archive-only']].filter(Boolean).length > 1) {
  throw Error('Usage: node scripts/recover-lab-checkout.mjs COMMIT SUBTREE --output FILE [--cache REPO] [--cache-only | --api-only | --archive-only] [--empty-npm-cache]');
}

const [major, minor] = process.versions.node.split('.').map(Number);
if (major !== 24 || minor < 15) throw Error('Recovery requires Node.js >=24.15 <25');

const startedAt = new Date().toISOString();
const workspace = await mkdtemp(join(tmpdir(), 'qstamp-verify-'));
const objects = join(workspace, 'objects');
const restored = join(workspace, 'stamp-protocol');
const output = resolve(values.output);
const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };

function git(directory, args, options = {}) {
  return spawnSync('git', ['-C', directory, ...args], {
    env: options.env ?? env, timeout: options.timeout ?? 25_000,
    encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
  });
}
function requireOk(result, description) {
  if (result.status !== 0) throw Error(description);
  return result.stdout.trim();
}
function checkTree(repo, spec) {
  const actual = requireOk(git(repo, ['rev-parse', spec]), 'Cannot resolve the pinned subtree');
  if (actual !== subtree) throw Error('Pinned subtree mismatch');
}
function diagnose(result) {
  if (/Could not resolve|Name or service not known|Temporary failure in name resolution/i.test(result.stderr ?? '')) return 'dns';
  if (result.error?.code === 'ETIMEDOUT' || /timed out/i.test(result.stderr ?? '')) return 'timeout';
  return 'git-unavailable';
}

try {
  await mkdir(objects);
  await mkdir(restored);
  let route = 'direct-git';
  let transport = 'ok';
  let source = objects;
  let sourceRef = commit;
  if (values['cache-only']) transport = 'explicit-offline-test';
  else if (values['api-only']) transport = 'explicit-api-test';
  else if (values['archive-only']) transport = 'explicit-archive-test';
  else {
    requireOk(git(objects, ['init', '-q']), 'Cannot initialize Git object storage');
    const remote = git(objects, ['fetch', '--quiet', '--depth=1', '--no-tags', repository, commit]);
    if (remote.status !== 0) transport = diagnose(remote);
  }
  let verifiedFiles;
  const cachedTreeAvailable = transport !== 'ok' && values.cache &&
    git(resolve(values.cache), ['cat-file', '-t', subtree]).stdout?.trim() === 'tree';
  if (transport !== 'ok' && (values['api-only'] || values['archive-only'] || (!values['cache-only'] && !cachedTreeAvailable))) {
    if (!values['api-only']) {
      try {
        verifiedFiles = await restoreFromArchive({ commit, subtree, destination: restored });
        route = 'github-pinned-archive';
      } catch (error) {
        if (!(error instanceof ArchiveUnavailable) || values['archive-only']) throw error;
      }
    }
    if (!verifiedFiles) {
      route = 'github-api-and-raw';
      verifiedFiles = await restoreFromGitHub({ commit, subtree, destination: restored });
    }
  } else {
    if (transport !== 'ok') {
      route = 'pinned-local-git-cache';
      source = resolve(values.cache);
      sourceRef = null;
    }
    if (sourceRef) checkTree(source, sourceRef + ':stamp-protocol');
    const listing = requireOk(git(source, ['ls-tree', '-r', subtree]), 'Cannot list pinned subtree');
    const entries = listing.split('\n');
    if (entries.length > 10_000 || entries.some(entry =>
        !/^100(?:644|755) blob [a-f0-9]{40}\t[-.\w/]+$/.test(entry))) throw Error('Unsupported subtree entries');
    verifiedFiles = entries.length;
    const indexEnv = { ...env, GIT_INDEX_FILE: join(workspace, 'checkout-index') };
    requireOk(git(source, ['read-tree', subtree], { env: indexEnv }), 'Cannot index pinned subtree');
    requireOk(git(source, ['checkout-index', '--all', '--prefix=' + restored + '/'], { env: indexEnv }),
      'Cannot restore pinned files');
  }
  if (route !== 'github-pinned-archive') {
    requireOk(git(restored, ['init', '-q']), 'Cannot initialize validation index');
    requireOk(git(restored, ['-c', 'core.autocrlf=false', 'add', '--force', '.']), 'Cannot index restored files');
    checkTree(restored, requireOk(git(restored, ['write-tree']), 'Cannot hash restored files'));
    await rm(join(restored, '.git'), { recursive: true, force: true });
  }

  const npmArgs = ['ci', '--offline', '--ignore-scripts', '--no-audit', '--no-fund'];
  if (values['empty-npm-cache']) npmArgs.push('--cache=' + join(workspace, 'fresh-npm-cache'));
  const install = spawnSync('npm', npmArgs, {
    cwd: restored, encoding: 'utf8', timeout: 30_000,
  });
  if (install.status !== 0) throw Error('Locked dependencies unavailable in trusted offline cache');

  const baseline = JSON.parse(await readFile(join(restored, 'COMPETITIVE-BENCHMARKS.json'), 'utf8'));
  const freshReport = join(workspace, 'hourly.json');
  const lab = spawnSync(process.execPath, ['scripts/competitive-lab.mjs', '--sources', '--output=' + freshReport], {
    cwd: restored, encoding: 'utf8', timeout: 90_000, maxBuffer: 8 * 1024 * 1024,
  });
  if (lab.status !== 0) throw Error('Restored competitive lab gate failed');
  const rawReport = await readFile(freshReport, 'utf8');
  const report = JSON.parse(rawReport);
  if (report.gate !== 'pass' || report.sourceMonitoringEnabled !== true) throw Error('Missing competitive lab acceptance');
  const pending = output + '.' + process.pid + '.tmp';
  await writeFile(pending, rawReport, { flag: 'wx', mode: 0o600 });
  try { await rename(pending, output); }
  finally { await rm(pending, { force: true }); }
  const statuses = Object.groupBy(report.sources, source => source.status);
  console.log(JSON.stringify({ startedAt, finishedAt: new Date().toISOString(), commit, subtree,
    route, transport, verifiedFiles, dependencyInstall: 'passed-offline', emptyNpmCache: Boolean(values['empty-npm-cache']),
    labGate: report.gate, tests: report.tests, baselineSourceCount: baseline.sources.length,
    sourceStatus: Object.fromEntries(Object.entries(statuses).map(([status, items]) => [status, items.length])) }, null, 2));
} finally {
  await rm(workspace, { recursive: true, force: true });
}
