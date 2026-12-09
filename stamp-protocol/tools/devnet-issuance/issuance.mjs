import { Keypair, PublicKey, SystemProgram, Transaction } from '@solana/web3.js';
import {
  AuthorityType, MINT_SIZE, TOKEN_PROGRAM_ID, createAssociatedTokenAccountInstruction,
  createInitializeMint2Instruction, createMintToCheckedInstruction, createSetAuthorityInstruction,
  getAssociatedTokenAddressSync, unpackAccount, unpackMint,
} from '@solana/spl-token';
import { supplyCapRaw } from '../../src/supply.mjs';

export const decimals = 6;
export const total = supplyCapRaw(decimals);
export const founderAmount = total / 10n;
export const treasuryAmount = total - founderAmount;

export function buildIssuance({ payer, mint, founder, treasury, mintRent }) {
  if (founder.equals(treasury)) throw Error('Founder and treasury must be distinct addresses');
  if (!PublicKey.isOnCurve(founder.toBytes())) throw Error('Founder must be an on-curve wallet');
  const founderToken = getAssociatedTokenAddressSync(mint, founder);
  const treasuryToken = getAssociatedTokenAddressSync(mint, treasury, true);

  const transaction = new Transaction({ feePayer: payer }).add(
    SystemProgram.createAccount({ fromPubkey: payer, newAccountPubkey: mint, space: MINT_SIZE,
      lamports: mintRent, programId: TOKEN_PROGRAM_ID }),
    createInitializeMint2Instruction(mint, decimals, payer, null),
    createAssociatedTokenAccountInstruction(payer, founderToken, founder, mint),
    createAssociatedTokenAccountInstruction(payer, treasuryToken, treasury, mint),
    createMintToCheckedInstruction(mint, founderToken, payer, founderAmount, decimals),
    createMintToCheckedInstruction(mint, treasuryToken, payer, treasuryAmount, decimals),
    createSetAuthorityInstruction(mint, payer, AuthorityType.MintTokens, null),
  );
  return { transaction, founderToken, treasuryToken };
}

export function verifyAllocation({ mintAddress, mintInfo, founder, founderToken, founderInfo,
  treasury, treasuryToken, treasuryInfo }) {
  const mint = unpackMint(mintAddress, mintInfo);
  const founderAccount = unpackAccount(founderToken, founderInfo);
  const treasuryAccount = unpackAccount(treasuryToken, treasuryInfo);
  if (!mint.isInitialized || mint.decimals !== decimals || mint.supply !== total ||
      mint.mintAuthority !== null || mint.freezeAuthority !== null ||
      !founderAccount.mint.equals(mintAddress) || !founderAccount.owner.equals(founder) ||
      founderAccount.amount !== founderAmount ||
      !treasuryAccount.mint.equals(mintAddress) || !treasuryAccount.owner.equals(treasury) ||
      treasuryAccount.amount !== treasuryAmount) throw Error('Issued allocation does not match QSTAMP policy');
  return { mint: mintAddress.toBase58(), decimals, supplyRaw: total.toString(),
    founderRaw: founderAmount.toString(), treasuryRaw: treasuryAmount.toString(), mintAuthority: null, freezeAuthority: null };
}

export function readKeypair(json) {
  const bytes = JSON.parse(json);
  if (!Array.isArray(bytes) || bytes.length !== 64 ||
      bytes.some(value => !Number.isInteger(value) || value < 0 || value > 255)) throw Error('Invalid Solana keypair file');
  return Keypair.fromSecretKey(Uint8Array.from(bytes));
}
