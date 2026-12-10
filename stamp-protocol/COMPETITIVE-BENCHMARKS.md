# Competitive Benchmarking Lab

Run `npm run bench:competitive -- --sources --output=COMPETITIVE-BENCHMARKS.json`
from this directory. A supervised worker can run the same command with
`--watch-minutes=60`. It runs the test suite, verifies the pinned classical
simulation, exercises routing invariants and observes approved public sources.
Failed checks cause a failing exit status in single-run mode. Source
availability and document changes are reported separately. Source bytes are
hashed only, are excluded from instructions, and cannot run commands.

The latency sample is a local synthetic routing decision. It excludes
network RPC, provider execution, signing, consensus and customer interaction.
No peer measurement below is comparable yet; quantitative release targets
are proposed engineering gates, not a published superiority claim.

| Criterion | Peer reference | QSTAMP evidence | Proposed paired-test target |
|---|---|---|---|
| Speed | Solana Pay and Jupiter | Local routing p95 in JSON; peer pending | Compare p50/p95 for identical finalized checkout on the same chain |
| Total cost | Jupiter and Stripe | Cap and net/fee rejection fixture; full cost pending | Zero spend above quoted cap; compare all landed fees on 100 paired requests |
| Security | Quantstamp and OpenZeppelin | Regression suite, independent audit pending | Zero unresolved applicable high/critical findings before release |
| Privacy | Zcash and Starknet | Network privacy unproven | Zero disallowed fields in pilot disclosure samples |
| Quantum readiness | QRL, Algorand and OQS | Application KATs; QPU metric pending | Run supported vectors and negative cases; same-instance QPU/classical benchmark |
| AI accuracy | Fetch.ai | Advisory synthetic evaluation | Report precision, recall and cost-weighted errors on a held-out real dataset |
| Scalability | Solana and Starknet | Local exercise, no peer-equivalent load | Replay a common 1,000-request mix and publish errors and concurrency |
| Continuity | Chainlink, Circle and bridge vendors | Fail-closed local and Devnet cases | Zero unsafe settlements under injected RPC disagreement |
| Recovery | Fireblocks and Stripe | Local snapshot replay | Zero reconciliation loss; measure RPO and RTO on durable hosting |
| Usability | Stripe and PayPal | Sandbox usability; independent pilot pending | Report completion and recovery rates from 10 comparable users per flow |
| Resource efficiency | NEAR Intents and Jupiter | Local routing elapsed samples | Benchmark p95 and peak memory in same capped environment |
| Financial integrations | Visa, Mastercard, Ripple and Stellar | Bank rail pending | Provider sandbox acceptance and reconciliation across supported destinations |
| Buyer and merchant protection | Stripe and PayPal | Devnet refund and local checkout | Zero duplicate fulfillment/refund effects in compound scenarios |

## Live baseline, 2026-12-10

The [read-only quote collector](scripts/observe-peer-quotes.mjs) issues three
paired ExactIn SOL/USDC requests without creating or executing a transaction.
The [receipt observer](scripts/observe-devnet-settlement.mjs) rechecks two
existing Devnet signatures against finalized token balance deltas and fees.
Use the [advantages register](QSTAMP-VERIFIED-ADVANTAGES.md) for the scope
and limitations of those results.

Run `node scripts/load-check.mjs COUNT` for a fresh loopback workload in a
separate process. This measures sandbox issuance through HTTP and SQLite,
including the final balance and supply assertions. Stages observed are
[100](evidence/loopback-load-100.json), [1,000](evidence/loopback-load-1000.json),
[10,000](evidence/loopback-load-10000.json) and
[100,000](evidence/loopback-load-100000.json). Shared hosting, persistent-disk
performance and network finality require distinct experiments.

The monitor reads the committed source baseline when a fresh checkout has
no previous output. A fingerprint is comparable only against the same URL.
