# Master acceptance matrix

| Gate | Evidence | Status |
|---|---|---|
| Scope and isolation | Branch stamp-protocol-development; changes under stamp-protocol | Verified for this change |
| Competitive coverage | 22 named comparators + two emerging infrastructure leads in primary-source registry | Initial reconnaissance; no fair peer execution comparison |
| Competitive lab | Executable monitor, fail-closed tests, route workload, optional supervised watch | Single-run evaluated; no always-on deployment claimed |
| Payment | Finalized same-token transfers, refund, checkout; deterministic route gate | Sandbox only; cross-asset, cross-chain payout and banking open |
| Quantum | Selected ACVP vectors, hybrid local tests and classical-only optimization benchmark | Hardware, side-channel and production key review open |
| AI | Synthetic advisory evaluation and rollback | Real-data measurement and autonomous operation open |
| Vault, Factory, Market, Identity, Shield, API, Governance | Existing sandbox regression suite | Production interoperability and independent assurance open |
| Privacy and Bridge | Privacy pending; bridge supports evidence only | ZK/privacy and actual cross-network settlement open |
| Supply chain | [Devnet SDK remediation](evidence/devnet-sdk-remediation.json) and [signing build and audits](evidence/telorith-signing-build.json) | Root, Devnet SDK and signing lockfile audits returned zero findings. Browser signing asset rebuilt byte-for-byte. Independent review remains open. |
| Existing security cases | Versioned registry and test links | Complete historical 100-case mapping unavailable in checked-out register |
| Commercial, IP and regulatory | Pilot and Mainnet review documents | Demand, trademark clearance, legal review and independent audit open |
| Mainnet | No production keys or funds | Owner gate and prerequisite evidence open |

## AQIC

The integrated diagnostic gate, small-model exact/QAOA comparison and local
journal reopen are verified. Provider and settlement automation, blind novel
repairs, independent training and scheduling, protected historical learning
and automated rollback remain open. See [AQIC evidence](AUTONOMY-BENCHMARKS.json).

## UPSE

Adapter separation, two-leg quote selection, distinct-asset settlement,
cross-merchant scoping and recovery after a lost payout response passed in a
controlled simulation. Live/testnet conversion, independent external
verification providers, full merchant integration and legal clearance remain open.

## Operations and checkout

| Requirement | Status | Evidence | Remaining acceptance condition |
|---|---|---|---|
| OPS-CHECKOUT | PARTIALLY_VERIFIED | [Git and cached subtree recovery](DNS-RECOVERY-EVIDENCE.md) | Prove end-to-end API-only recovery, and repeat after actual scheduler transport loss |
| OPS-SCHEDULE | BLOCKED | Scheduled environment recorded DNS failure and Node 22 | A recurring successful run in an approved compatible environment with retained receipts |

AQIC recovery can be initiated via the central CLI. The compatible runtime
check, pinned-cache route, and GitHub metadata and raw-content verification
have dedicated acceptance evidence. The production-like recurring scheduler
gate still requires three independently observed successful cycles.

`OPS-CHECKOUT` remains PARTIALLY_VERIFIED. AQIC verified and ran the
archive-restored checkout with no local Git cache and an empty npm cache.
Per-file API availability and scheduled production-like recovery remain distinct gates.

The competitive monitor reports source coverage separately from software
acceptance. Bounded transport fallback and URL-scoped marker comparison
are under regression tests. Historical content reconstruction and complete
coverage every cycle remain open.

AQIC's [real-module optimizer repair probe](AUTONOMOUS-REPAIR-EVIDENCE.md)
is partially verified: two injected arithmetic regressions are repaired
in isolation and an unsupported defect is rejected. Broader blind defects,
learning across modules and autonomous promotion remain open.

## TELORITH operational checks — 2026-12-12

| Requirement | State | Reproduction and limits |
|---|---|---|
| UPSE dispatch exclusion | PARTIALLY_VERIFIED | Run node --test test/upse.test.mjs. Two child processes share one SQLite file. Crash leaves a durable claim. Reconciliation requires final proof, and a lookup-enabled simulator must return the same attempt. Legacy simulation retries rely on provider idempotency. No multiple-host or live payout certification. |
| AQIC ordering | PARTIALLY_VERIFIED | Run node scripts/aqic-unit-repair-check.mjs. See evidence/aqic-ordering.json at 97623db. The search knows the operator grammar. Reference comparison occurs outside the search. No unrestricted code promotion. |
| AQIC telemetry | IN_PROGRESS | Run node --test test/aqic-monitor.test.mjs. Read /api/status aqicMonitor. Scores predict the next scheduled RPC read outcome, including stalled height. Only while the service is running. Prior v1 scores exclude stalls and remain separate. File-backed persistence requires durable storage. Synthetic alternating outcomes cannot establish live advantage. |
| Independent security assurance | BLOCKED | Second code review covered UPSE and monitoring only. Require independent scope, findings, remediation and retest before commercial reliance. |
