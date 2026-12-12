import assert from 'node:assert/strict';
import test from 'node:test';
import { Connection, Keypair, PublicKey, Transaction } from '@solana/web3.js';
import { createNoopSigner } from '@solana/kit';
import { getMintToCheckedInstruction } from '@solana-program/token';
import { start } from 'solana-bankrun';
import { buildIssuance, verifyAllocation, MINT_SIZE, toLegacyInstruction } from './issuance.mjs';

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
  const accounts = {
    mintAddress: mint.publicKey, mintInfo: await bank.getAccount(mint.publicKey),
    founder, founderToken, founderInfo: await bank.getAccount(founderToken),
    treasury, treasuryToken, treasuryInfo: await bank.getAccount(treasuryToken),
  };
  const verified = verifyAllocation(accounts);
  assert.throws(() => verifyAllocation({
    ...accounts, founderInfo: { ...accounts.founderInfo, owner: PublicKey.default },
  }), /valid owner and size/);
  assert.throws(() => verifyAllocation({
    ...accounts, founderInfo: { ...accounts.founderInfo, data: new Uint8Array(164) },
  }), /valid owner and size/);
  assert.throws(() => verifyAllocation({
    ...accounts, founderToken: treasuryToken,
  }), /allocation does not match/);
  assert.equal(verified.supplyRaw, '1000000000000');
  assert.equal(verified.founderRaw, '100000000000');
  assert.equal(verified.treasuryRaw, '900000000000');
  assert.equal(verified.mintAuthority, null);
  const repeat = new Transaction({ feePayer: payer.publicKey, recentBlockhash: context.lastBlockhash })
    .add(toLegacyInstruction(getMintToCheckedInstruction({
      mint: mint.publicKey.toBase58(), token: founderToken.toBase58(),
      mintAuthority: createNoopSigner(payer.publicKey.toBase58()), amount: 1n, decimals: 6,
    })));
  repeat.sign(payer);
  const result = await bank.tryProcessTransaction(repeat);
  assert.ok(result.result);
});

test('rejects a duplicate distribution recipient', () => {
  const payer = PublicKey.default;
  const founder = Keypair.generate().publicKey;
  assert.throws(() => buildIssuance({ payer, founder, treasury: founder }), /distinct/);
});

test('the upgraded RPC client round-trips a Solana JSON-RPC request', async () => {
  const genesis = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
  const connection = new Connection('https://api.devnet.solana.com', {
    async fetch(url, { body }) {
      assert.equal(url, 'https://api.devnet.solana.com');
      const { id, method, jsonrpc, params } = JSON.parse(body);
      assert.equal(method, 'getGenesisHash');
      assert.deepEqual(params, []);
      assert.equal(jsonrpc, '2.0');
      return new Response(JSON.stringify({ id, jsonrpc, result: genesis }));
    },
  });
  assert.equal(await connection.getGenesisHash(), genesis);
});
