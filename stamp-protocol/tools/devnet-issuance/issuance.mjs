import { Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js';
import { createNoopSigner, isSignerRole, isWritableRole } from '@solana/kit';
import {
  AccountState, ASSOCIATED_TOKEN_PROGRAM_ADDRESS, AuthorityType, TOKEN_PROGRAM_ADDRESS,
  getCreateAssociatedTokenInstruction, getInitializeMint2Instruction, getMintDecoder, getMintSize,
  getMintToCheckedInstruction, getSetAuthorityInstruction, getTokenDecoder, getTokenSize,
} from '@solana-program/token';
import { supplyCapRaw } from '../../src/supply.mjs';

export const decimals = 6;
export const total = supplyCapRaw(decimals);
export const founderAmount = total / 10n;
export const treasuryAmount = total - founderAmount;

export const MINT_SIZE = getMintSize();
const tokenProgram = new PublicKey(TOKEN_PROGRAM_ADDRESS);
const associatedProgram = new PublicKey(ASSOCIATED_TOKEN_PROGRAM_ADDRESS);

export function toLegacyInstruction({ programAddress, accounts, data }) {
  return new TransactionInstruction({
    programId: new PublicKey(programAddress),
    keys: accounts.map(({ address, role }) => ({
      pubkey: new PublicKey(address), isSigner: isSignerRole(role), isWritable: isWritableRole(role),
    })),
    data: Buffer.from(data),
  });
}

function tokenAddress(mint, owner) {
  return PublicKey.findProgramAddressSync([owner.toBuffer(), tokenProgram.toBuffer(), mint.toBuffer()], associatedProgram)[0];
}

export function buildIssuance({ payer, mint, founder, treasury, mintRent }) {
  if (founder.equals(treasury)) throw Error('Founder and treasury must be distinct addresses');
  if (!PublicKey.isOnCurve(founder.toBytes())) throw Error('Founder must be an on-curve wallet');
  const mintAddress = mint.toBase58();
  const payerSigner = createNoopSigner(payer.toBase58());
  const founderToken = tokenAddress(mint, founder);
  const treasuryToken = tokenAddress(mint, treasury);

  const tokenInstructions = [
    getInitializeMint2Instruction({ mint: mintAddress, decimals, mintAuthority: payerSigner.address }),
    ...[[founder, founderToken], [treasury, treasuryToken]].map(([owner, ata]) =>
      getCreateAssociatedTokenInstruction({ payer: payerSigner, ata: ata.toBase58(), owner: owner.toBase58(),
        mint: mintAddress, tokenProgram: TOKEN_PROGRAM_ADDRESS })),
    ...[[founderToken, founderAmount], [treasuryToken, treasuryAmount]].map(([token, amount]) =>
      getMintToCheckedInstruction({ mint: mintAddress, token: token.toBase58(), mintAuthority: payerSigner, amount, decimals })),
    getSetAuthorityInstruction({ owned: mintAddress, owner: payerSigner, authorityType: AuthorityType.MintTokens, newAuthority: null }),
  ];
  const transaction = new Transaction({ feePayer: payer }).add(
    SystemProgram.createAccount({ fromPubkey: payer, newAccountPubkey: mint, space: MINT_SIZE,
      lamports: mintRent, programId: tokenProgram }),
    ...tokenInstructions.map(toLegacyInstruction),
  );
  return { transaction, founderToken, treasuryToken };
}

function decodeClassicAccount(info, size, decoder) {
  if (!info || !tokenProgram.equals(info.owner) || info.data.length !== size) {
    throw Error('Expected a classic SPL Token account with a valid owner and size');
  }
  return decoder.decode(info.data);
}

export function verifyAllocation({ mintAddress, mintInfo, founder, founderToken, founderInfo,
  treasury, treasuryToken, treasuryInfo }) {
  const mint = decodeClassicAccount(mintInfo, MINT_SIZE, getMintDecoder());
  const mintKey = mintAddress.toBase58();
  if (!mint.isInitialized || mint.decimals !== decimals || mint.supply !== total ||
      mint.mintAuthority.__option !== 'None' || mint.freezeAuthority.__option !== 'None') {
    throw Error('Issued allocation does not match QSTAMP policy');
  }
  for (const [owner, token, info, expected] of [
    [founder, founderToken, founderInfo, founderAmount],
    [treasury, treasuryToken, treasuryInfo, treasuryAmount],
  ]) {
    const account = decodeClassicAccount(info, getTokenSize(), getTokenDecoder());
    if (!token.equals(tokenAddress(mintAddress, owner)) || account.mint !== mintKey || account.owner !== owner.toBase58() ||
        account.state !== AccountState.Initialized || account.amount !== expected) {
      throw Error('Issued allocation does not match QSTAMP policy');
    }
  }
  return { mint: mintKey, decimals, supplyRaw: total.toString(),
    founderRaw: founderAmount.toString(), treasuryRaw: treasuryAmount.toString(), mintAuthority: null, freezeAuthority: null };
}

export function readKeypair(json) {
  const bytes = JSON.parse(json);
  if (!Array.isArray(bytes) || bytes.length !== 64 ||
      bytes.some(value => !Number.isInteger(value) || value < 0 || value > 255)) throw Error('Invalid Solana keypair file');
  return Keypair.fromSecretKey(Uint8Array.from(bytes));
}
