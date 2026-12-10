import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

const digest = source => createHash('sha256').update(source).digest('hex');
const limit = 32;
const opposites = new Map([['+', '-'], ['-', '+'], ['+=', '-='], ['-=', '+=']]);

// The caller supplies a disposable local module. This search never imports it
// or receives the independent verifier's test inputs.
export async function repairArithmeticOperators(file, verify) {
  const original = await readFile(file, 'utf8');
  if (Buffer.byteLength(original) > 32_768) throw Error('AQIC repair input exceeds its byte budget');
  if (await verify(file)) return { status: 'no-defect', baselinePassed: true, attempts: [] };
  const candidates = [...original.matchAll(/(?<=\s)([+-]=?)(?=\s)/g)];
  if (candidates.length > limit) throw Error('AQIC repair exceeds its candidate budget');
  const attempts = [];
  for (const token of candidates) {
    const offset = token.index;
    const replacement = opposites.get(token[0]);
    const proposal = original.slice(0, offset) + replacement + original.slice(offset + token[0].length);
    let accepted = false;
    try {
      await writeFile(file, proposal);
      accepted = await verify(file) === true;
    } finally {
      if (!accepted) await writeFile(file, original);
    }
    const line = original.slice(0, offset).split('\n').length;
    const edit = { line, from: token[0], to: replacement, candidateSha256: digest(proposal), accepted };
    attempts.push(edit);
    if (accepted) {
      return { status: 'accepted-in-sandbox', baselinePassed: false, originalSha256: digest(original),
        attempts, edit };
    }
  }
  return { status: 'rejected', baselinePassed: false, originalSha256: digest(original), attempts };
}
