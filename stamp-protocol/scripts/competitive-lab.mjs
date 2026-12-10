import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFile, writeFile, readdir, rename } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { choosePaymentRoute } from '../src/payment-route-policy.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const digest = input => createHash('sha256').update(input).digest('hex');

function run(args) {
  const result = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', timeout: 90_000, maxBuffer: 4_000_000 });
  return { passed: result.status === 0, output: result.stdout ?? '', error: result.error?.code ?? null };
}

const invoice = { net: '50000000', fee: '250000', maxInput: '1000', outputMint: 'test-mint', destination: 'test-destination' };
const quote = { id: 'safe', input: '900', minOutput: '50250000', net: invoice.net, fee: invoice.fee,
  outputMint: invoice.outputMint, destination: invoice.destination, expires: 200 };
const fixtures = [
  { name: 'exact net and fee', quotes: [quote], expected: 'classical' },
  { name: 'minimum output below invoice and fee', quotes: [{ ...quote, minOutput: '50249999' }], expected: 'unavailable' },
  { name: 'wrong destination', quotes: [{ ...quote, destination: 'another-destination' }], expected: 'unavailable' },
  { name: 'expired locked quote', quotes: [{ ...quote, expires: 100 }], expected: 'unavailable' },
  { name: 'over approved spending cap', quotes: [{ ...quote, input: '1001' }], expected: 'unavailable' },
  { name: 'advisory outage and invalid alternative', quotes: [quote, { ...quote, id: 'bad', minOutput: '0' }],
    suggest: () => { throw Error('test fault'); }, expected: 'classical' },
  { name: 'invalid advisory selection and insufficient quote', quotes: [quote, { ...quote, id: 'bad', minOutput: '0' }],
    suggest: () => 'bad', expected: 'classical' },
];

async function exerciseRouting() {
  const samples = [];
  const checks = fixtures.map(({name}) => ({name, passed: true}));
  for (let i = 0; i < 50; i++) {
    for (const [index, fixture] of fixtures.entries()) {
      const start = performance.now();
      const result = await choosePaymentRoute({ invoice, quotes: fixture.quotes, suggest: fixture.suggest, clock: () => 100 });
      samples.push(performance.now() - start);
      checks[index].passed &&= result.mode === fixture.expected &&
        (result.mode === 'unavailable' || result.quote?.id === 'safe');
    }
  }
  samples.sort((a, b) => a - b);
  return { scope: 'local routing policy on synthetic data', observations: samples.length,
    p95Ms: Number(samples[Math.ceil(0.95 * samples.length) - 1].toFixed(4)), checks };
}

async function observe(source, previous) {
  try {
    const response = await fetch(source.url, { signal: AbortSignal.timeout(8500), redirect: 'error',
      headers: { accept: 'text/html,application/json;q=0.9,*/*;q=0.1' } });
    if (!response.ok || !response.body) return { id: source.id, status: 'unavailable', url: source.url, httpStatus: response.status };
    const reader = response.body.getReader();
    const chunks = [];
    let remaining = 65_536;
    try {
      while (remaining > 0) {
        const { done, value } = await reader.read();
        if (done) break;
        const piece = value.subarray(0, remaining);
        chunks.push(piece);
        remaining -= piece.length;
      }
    } finally { await reader.cancel().catch(() => {}); }
    const prefixSha256 = digest(Buffer.concat(chunks));
    return { id: source.id, url: source.url, status: previous ? (previous === prefixSha256 ? 'unchanged' : 'changed') : 'observed',
      prefixSha256, bytes: 65_536 - remaining, observedAt: new Date().toISOString() };
  } catch {
    return { id: source.id, status: 'unavailable', url: source.url };
  }
}

async function cycle({ sources, output }) {
  const testFiles = (await readdir(new URL('../test/', import.meta.url))).filter(name => name.endsWith('.test.mjs')).sort();
  const tests = run(['--test', ...testFiles.map(name => 'test/' + name)]);
  const aqic = run(['scripts/aqic.mjs']);
  let diagnostic;
  try { diagnostic = JSON.parse(aqic.output); }
  catch { diagnostic = null; }
  const probePassed = id => diagnostic?.monitored?.some(probe => probe.id === id && probe.passed) === true;
  const routing = await exerciseRouting();
  const config = JSON.parse(await readFile(new URL('../COMPETITIVE-SOURCES.json', import.meta.url), 'utf8'));
  const published = JSON.parse(await readFile(new URL('../COMPETITIVE-BENCHMARKS.json', import.meta.url), 'utf8'));
  let prior = published;
  if (output) {
    try { prior = JSON.parse(await readFile(output, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  const previous = new Map([...published.sources, ...(prior.sources ?? [])]
    .filter(source => source.prefixSha256 && source.url)
    .map(source => [source.url, source.prefixSha256]));
  const observations = [];
  if (sources) {
    for (let i=0;i<config.length;i+=4) {
      observations.push(...await Promise.all(config.slice(i,i+4).map(item=>observe(item,previous.get(item.url)))));
    }
  }
  const readCounter = key => Number(tests.output.match(new RegExp('^ℹ '+key+' (\\d+)$','m'))?.[1] ?? 0);
  const testCounts = { total: readCounter('tests'), pass: readCounter('pass'), fail: readCounter('fail') };
  const git = spawnSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8',timeout:2000});
  const passed = tests.passed && testCounts.total > 0 && testCounts.pass === testCounts.total && testCounts.fail === 0 && aqic.passed && diagnostic?.passed === true &&
    routing.checks.every(item=>item.passed);
  const priorities = [
    ...(!passed ? ['Investigate regression before accepting changes'] : []),
    ...(observations.some(item=>item.status==='changed') ? ['Review changed source documents before updating capability claims'] : []),
    ...(observations.some(item=>item.status==='unavailable') ? ['Recheck unavailable public sources'] : []),
    'Acquire comparable peer execution evidence before ranking performance',
  ];
  const result = { schema: 1, checkedAt: new Date().toISOString(), baseCommit: git.stdout?.trim() || null,
    runtime: {node:process.version,platform:process.platform,arch:process.arch},
    gate: passed?'pass':'fail', tests: { ...testCounts, outputSha256: digest(tests.output), error:tests.error },
    quantum: {scope:'classical simulation only', fixtureVerified:probePassed('quantum-simulation')},
    autonomousRecovery: { passed: probePassed('recovery') },
    aqic: { passed: aqic.passed, outputSha256: digest(aqic.output), error: aqic.error, diagnostic },
    routing, sourceMonitoringEnabled:sources, sources:observations, priorities, superiorityClaims:[] };
  if (output) {
    const temporary = output+'.'+process.pid+'.tmp';
    await writeFile(temporary, JSON.stringify(result,null,2)+'\n', {mode:0o600,flag:'wx'});
    await rename(temporary,output);
  }
  console.log(JSON.stringify(result));
  if (!passed) {
    process.stderr.write(tests.output);
    process.exitCode=1;
  }
}

const args=process.argv.slice(2);
const sources=args.includes('--sources');
const output=args.find(arg=>arg.startsWith('--output='))?.slice(9);
const minutesArg=args.find(arg=>arg.startsWith('--watch-minutes='));
const minutes=minutesArg ? Number(minutesArg.slice(16)) : null;
if (args.some(arg=>arg!=='--sources'&&!arg.startsWith('--output=')&&!arg.startsWith('--watch-minutes=')) ||
    (minutesArg && (!Number.isSafeInteger(minutes)||minutes<15||minutes>1440||!output))) {
  throw Error('Use --sources, --output=PATH and optionally --watch-minutes=15..1440 with an output path');
}
do {
  await cycle({sources,output});
  if (!minutes) break;
  await delay(minutes*60_000);
} while (true);
