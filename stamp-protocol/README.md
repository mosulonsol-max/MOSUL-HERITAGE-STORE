# QSTAMP — AI & Quantum-Ready Financial Infrastructure

Development only. No production assets, custody, or token issuance authorized. Independent of STAMP, Quantstamp, Solana and Zcash organizations. Name subject to trademark clearance.

## Product requirements
Maximum issuance: 1,000,000 QSTAMP; target initial price USD 1, not guaranteed. No mandatory burn. Optional burn evidence is a legacy service, not the economic core.

## Acceptance matrix
All rows are OPEN until implementation, reproducible tests and evidence are linked.

| Module | Required evidence |
|---|---|
| Vault | Authorized deposits and withdrawals, solvency reconciliation, replay and concurrency tests, testnet receipts |
| Payments | Exact integer settlement, idempotency, fee disclosure and reconciliation |
| Asset factory | Supply caps, authority controls, testnet mint and transfer |
| Market | Ownership, atomic settlement, cancellation and adversarial tests |
| Privacy and identity | Explicit disclosure policy, verified proofs, authorization and negative tests |
| Solana and Zcash | Independent chain adapters, finality, reorg handling, testnet evidence; no unsupported native shielded asset claims |
| Quantum security | Crypto agility, hybrid authentication, ML-KEM/ML-DSA/SLH-DSA standard vectors, threat model and migration plan; application security does not imply chain security |
| AI | Measured risk detection, model evaluation, isolated repair proposals, regression gates and audit trail |
| API and UI | Authenticated endpoints, accessible workflows, integration tests |
| Operations | Durable state, recovery drills, monitoring, secret isolation, independent security review |
| Legal | Trademark clearance, dependency licenses and SBOM, jurisdiction-specific financial compliance |
| Release | Reproducible build, testnet deployment, independent review and explicit production authorization |

## Implementation constraints
Use original implementation and appropriately licensed dependencies. Public ZcashMEME documentation is a conceptual reference only; no reuse license was located. Do not copy its source, branding or configuration. Preserve existing burn verifier tests as optional functionality. Do not claim quantum hardware use or advantage without measured evidence against classical baselines. No automated AI access to production signing keys. No real funds, mainnet issuance or production deployment without explicit approval. Keep all changes inside stamp-protocol on stamp-protocol-development; never modify MOSUL store or main.
