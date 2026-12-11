import { createPublicKey, randomBytes, verify } from 'node:crypto';
import { MAX_SUPPLY, supplyCapRaw } from './supply.mjs';

const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const spki = Buffer.from('302a300506032b6570032100', 'hex');
export const issuance = Object.freeze({
  network: 'mainnet-beta', symbol: 'TLRTH', decimals: 6,
  founderRaw: 100_000n * 10n ** 6n, treasuryRaw: (MAX_SUPPLY - 100_000n) * 10n ** 6n,
  supplyRaw: supplyCapRaw(6),
});

export function decodeWallet(address) {
  if (typeof address !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) {
    throw Error('Invalid Solana public address');
  }
  let value = 0n;
  for (const digit of address) value = 58n * value + BigInt(alphabet.indexOf(digit));
  const leading = address.match(/^1*/)[0].length;
  const hex = value === 0n ? '' : value.toString(16);
  const bytes = Buffer.concat([Buffer.alloc(leading), Buffer.from(hex.length % 2 ? '0' + hex : hex, 'hex')]);
  if (bytes.length !== 32) throw Error('Invalid Solana address length');
  return bytes;
}

function message({ address, role, nonce, issuedAt, expiresAt }) {
  decodeWallet(address);
  if (!['founder', 'treasury', 'fee-payer'].includes(role) || !/^[a-f0-9]{64}$/.test(nonce) ||
      !Number.isSafeInteger(issuedAt) || !Number.isSafeInteger(expiresAt) ||
      expiresAt - issuedAt !== 15 * 60_000) throw Error('Invalid ownership challenge');
  return [
    'TELORITH wallet-control proof v1', 'This message moves no funds and does not authorize issuance.',
    issuance.network, role, address, new Date(issuedAt).toISOString(),
    new Date(expiresAt).toISOString(), nonce,
  ].join('\n');
}

export function issueWalletChallenge(address, role, now = Date.now()) {
  const challenge = { address, role, nonce: randomBytes(32).toString('hex'), issuedAt: now, expiresAt: now + 15 * 60_000 };
  return { ...challenge, message: message(challenge) };
}

export function verifyWalletChallenge(challenge, signature, now = Date.now()) {
  if (!Buffer.isBuffer(signature) || signature.length !== 64 || !Number.isSafeInteger(now)) return false;
  try {
    const canonical = message(challenge);
    if (challenge.message !== canonical || now < challenge.issuedAt || now >= challenge.expiresAt) return false;
    const key = createPublicKey({ key: Buffer.concat([spki, decodeWallet(challenge.address)]), type: 'spki', format: 'der' });
    return verify(null, Buffer.from(canonical, 'utf8'), key, signature);
  } catch {
    return false;
  }
}

export function verifyIssuanceState({ mint, founderAccount, treasuryAccount, expected, finalized }) {
  const unique = [expected?.mint, expected?.founder, expected?.treasury];
  if (new Set(unique).size !== unique.length) return false;
  try { unique.forEach(decodeWallet); } catch { return false; }
  const sameAccount = (account, recipient, units) => account?.mint === expected.mint &&
    account.owner === recipient && account.amount === units.toString() && account.state === 'initialized';
  return finalized === true && mint?.address === expected.mint && mint.decimals === issuance.decimals &&
    mint.supply === issuance.supplyRaw.toString() && mint.mintAuthority === null && mint.freezeAuthority === null &&
    sameAccount(founderAccount, expected.founder, issuance.founderRaw) &&
    sameAccount(treasuryAccount, expected.treasury, issuance.treasuryRaw);
}
