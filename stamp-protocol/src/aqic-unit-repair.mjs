import { createHash } from 'node:crypto';
import { open, lstat, constants } from 'node:fs/promises';

const digest = source => createHash('sha256').update(source).digest('hex');
const limit = 32;
const opposites = new Map([['+', '-'], ['-', '+'], ['+=', '-='], ['-=', '+=']]);

// The caller supplies a disposable local module. This search never imports it
// or receives the independent verifier's test inputs.
export async function repairArithmeticOperators(file, verify) {
  return search(file, verify, /(?<=\s)([+-]=?)(?=\s)/g, opposites);
}

export function repairRouteBounds(file, verify) {
  return search(file, verify, /(?<=\s)([<>]=?)(?=\s)/g,
    new Map([['>', '>='], ['>=', '>'], ['<', '<='], ['<=', '<']]), true);
}

async function search(file, verify, pattern, replacements, pairs=false) {
  const handle = await open(file, constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 32768) throw Error('Unsafe repair target or byte budget exceeded');
    async function check() {
      const current = await lstat(file);
      if (current.ino !== stat.ino || current.dev !== stat.dev || current.nlink !== 1)
        throw Error('Repair target changed');
    }
    async function read() {
      await check();
      const buffer = Buffer.alloc(32769);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      if (bytesRead > 32768 || bytesRead !== (await handle.stat()).size) throw Error('Invalid repair size');
      return new TextDecoder('utf8', { fatal:true, ignoreBOM:true }).decode(buffer.subarray(0, bytesRead));
    }
    async function write(value) {
      await check();
      const data = Buffer.from(value);
      if (data.length > 32768) throw Error('Candidate too large');
      if ((await handle.write(data,0,data.length,0)).bytesWritten !== data.length) throw Error('Short write');
      await handle.truncate(data.length);
    }
    async function gate(expected) {
      const result = await verify(file);
      if (await read() !== expected || typeof result !== 'boolean') throw Error('Invalid independent verification');
      return result;
    }
    const original = await read();
    if (await gate(original)) return { status:'no-defect', baselinePassed:true, attempts:[] };
    const candidates = [...original.matchAll(pattern)];
    return await propose(candidates, replacements, original, write, gate, pairs);
  } finally { await handle.close(); }
}

async function propose(candidates, replacements, original, write, gate, pairs) {
  if (candidates.length > limit) throw Error('AQIC repair exceeds its candidate budget');
  const attempts = [];
  const plans = candidates.map(token => [token]);
  // Prefer nearby interactions and keep the total verification budget fixed.
  if (pairs) {
    for (let gap=1; gap<candidates.length && plans.length<limit; gap++)
      for (let i=gap; i<candidates.length && plans.length<limit; i++)
        plans.push([candidates[i], candidates[i-gap]]);
  }
  for (const plan of plans) {
    let proposal = original;
    const changes = plan.map(token => {
      const offset = token.index;
      const replacement = replacements.get(token[0]);
      proposal = proposal.slice(0, offset) + replacement + proposal.slice(offset + token[0].length);
      return { line: original.slice(0,offset).split('\n').length, from:token[0], to:replacement };
    });
    let accepted = false;
    try {
      await write(proposal);
      accepted = await gate(proposal);
    } finally {
      if (!accepted) await write(original);
    }
    const edit = { ...(changes.length===1 ? changes[0] : {changes}), candidateSha256:digest(proposal), accepted };
    attempts.push(edit);
    if (accepted) {
      return { status: 'accepted-in-sandbox', baselinePassed: false, originalSha256: digest(original),
        attempts, edit };
    }
  }
  return { status: 'rejected', baselinePassed: false, originalSha256: digest(original), attempts };
}

// Search ordering decisions inside comparators without touching invoice bounds.
export function repairOrdering(file,verify) {
  return search(file,verify,/(?<=\))[<>](?=BigInt\()/g,
    new Map([['<','>'],['>','<']]),true);
}
