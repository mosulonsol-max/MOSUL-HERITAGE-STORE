import { readFile } from 'node:fs/promises';
import { Connection, PublicKey, sendAndConfirmTransaction } from '@solana/web3.js';
import { MINT_SIZE } from '@solana/spl-token';
import { buildIssuance, verifyAllocation, readKeypair } from './issuance.mjs';

const [command, payerFile, mintFile, founderAddress, treasuryAddress] = process.argv.slice(2);
if (!['simulate', 'issue'].includes(command) || !payerFile || !mintFile || !founderAddress || !treasuryAddress) {
  throw Error('Usage: node devnet.mjs simulate|issue PAYER_FILE MINT_FILE FOUNDER_ADDRESS TREASURY_ADDRESS');
}
const payer = readKeypair(await readFile(payerFile, 'utf8'));
const mint = readKeypair(await readFile(mintFile, 'utf8'));
const founder = new PublicKey(founderAddress);
const treasury = new PublicKey(treasuryAddress);
const connection = new Connection('https://api.devnet.solana.com', { commitment: 'finalized', disableRetryOnRateLimit: true });
if (await connection.getGenesisHash() !== 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG') {
  throw Error('Unexpected genesis. Devnet transactions only.');
}
const { transaction, founderToken, treasuryToken } = buildIssuance({
  payer: payer.publicKey, mint: mint.publicKey, founder, treasury,
  mintRent: await connection.getMinimumBalanceForRentExemption(MINT_SIZE),
});
const addresses = [mint.publicKey, founderToken, treasuryToken];
const readAllocation = async () => {
  const [mintInfo, founderInfo, treasuryInfo] = await connection.getMultipleAccountsInfo(addresses);
  return mintInfo ? verifyAllocation({ mintAddress: mint.publicKey, mintInfo, founder, founderToken,
    founderInfo, treasury, treasuryToken, treasuryInfo }) : null;
};
const existing = await readAllocation();
if (existing) {
  console.log(JSON.stringify({ network: 'devnet', existing: true, ...existing }, null, 2));
} else if (command === 'simulate') {
  const { value } = await connection.simulateTransaction(transaction, [payer, mint]);
  if (value.err) throw Error('Devnet simulation rejected: ' + JSON.stringify(value.err));
  console.log(JSON.stringify({ network: 'devnet', simulated: true, unitsConsumed: value.unitsConsumed }));
} else {
  const signature = await sendAndConfirmTransaction(connection, transaction, [payer, mint], {
    commitment: 'finalized', preflightCommitment: 'finalized',
  });
  const allocation = await readAllocation();
  if (!allocation) throw Error('Mint data not visible after finalization');
  console.log(JSON.stringify({ network: 'devnet', signature, ...allocation }, null, 2));
}
