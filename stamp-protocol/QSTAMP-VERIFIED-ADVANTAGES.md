# QSTAMP Verified Advantages

No entry qualifies as of 2026-12-10. The live observations below establish
measurement baselines for future paired execution.

- [Jupiter and Raydium quote samples](evidence/peer-quotes-observed.json).
  Three concurrent pairs for SOL to USDC. Two pairs have different reported
  slippage settings. Quotes exclude the realized settlement and landed fees.
- [Finalized Devnet settlement receipts](evidence/devnet-settlement-observed.json).
  Two read-only Solana RPC observations verify token balance effects and
  network fees. RPC retrieval time measures receipt retrieval.
- [100,000 local commands](evidence/loopback-load-100000.json).
  Private loopback ledger workload with in-memory storage and concurrency 40.
