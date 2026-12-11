import { readFile } from 'node:fs/promises';
import { issueWalletChallenge, verifyWalletChallenge } from '../src/telorith-launch-evidence.mjs';

const [action, first, second, ...rest] = process.argv.slice(2);
if (rest.length || (action !== 'issue' && action !== 'verify') || !first || !second) {
  throw Error('Use issue ROLE ADDRESS or verify CHALLENGE_FILE BASE64_SIGNATURE');
}
if (action === 'issue') console.log(JSON.stringify(issueWalletChallenge(second, first), null, 2));
else {
  const parsed = JSON.parse(await readFile(first, 'utf8'));
  const signature = /^[A-Za-z0-9+/]{86}==$/.test(second) ? Buffer.from(second, 'base64') : null;
  const valid = verifyWalletChallenge(parsed, signature);
  console.log(JSON.stringify({ valid, purpose: 'wallet-control-proof' }));
  if (!valid) process.exitCode = 1;
}
