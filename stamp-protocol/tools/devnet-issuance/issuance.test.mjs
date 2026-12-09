import assert from 'node:assert/strict';
import test from 'node:test';
import { Keypair, PublicKey, Transaction } from '@solana/web3.js';
import { MINT_SIZE, createMintToCheckedInstruction } from '@solana/spl-token';
import { start } from 'solana-bankrun';
import { buildIssuance, verifyAllocation } from './issuance.mjs';

test('SPL programs execute the distribution and reject another mint', async () => {
  const context = await start([], []);
  const bank = context.banksClient;
  const payer = context.payer;
  const mint = Keypair.generate();
  const founder = Keypair.generate().publicKey;
  const treasury = Keypair.generate().publicKey;
  const rent = await bank.getRent();
  const built = buildIssuance({
    payer: payer.publicKey, mint: mint.publicKey, founder, treasury,
    mintRent: Number(rent.minimumBalance(BigInt(MINT_SIZE))),
  });
  const { transaction, founderToken, treasuryToken } = built;
  transaction.recentBlockhash = context.lastBlockhash;
  transaction.sign(payer, mint);
  await bank.processTransaction(transaction);
  const verified = verifyAllocation({
    mintAddress: mint.publicKey, mintInfo: await bank.getAccount(mint.publicKey),
    founder, founderToken, founderInfo: await bank.getAccount(founderToken),
    treasury, treasuryToken, treasuryInfo: await bank.getAccount(treasuryToken),
  });
  assert.equal(verified.supplyRaw, '1000000000000');
  assert.equal(verified.founderRaw, '100000000000');
  assert.equal(verified.treasuryRaw, '900000000000');
  assert.equal(verified.mintAuthority, null);
  const repeat = new Transaction({ feePayer: payer.publicKey, recentBlockhash: context.lastBlockhash })
    .add(createMintToCheckedInstruction(mint.publicKey, founderToken, payer.publicKey, 1n, 6));
  repeat.sign(payer);
  const result = await bank.tryProcessTransaction(repeat);
  assert.ok(result.result);
});

test('rejects a duplicate distribution recipient', () => {
  const payer = PublicKey.default;
  const founder = Keypair.generate().publicKey;
  assert.throws(() => buildIssuance({ payer, founder, treasury: founder }), /distinct/);
});
