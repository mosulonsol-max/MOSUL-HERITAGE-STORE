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

## Sandbox runtime

Run `npm ci && npm test` with Node.js 24.22.3, then `npm start`. The default server
listens on port 8080 and exposes a read-only dashboard. Set `QSTAMP_DB` to a
SQLite path on private persistent storage for a durable sandbox. The default
in-memory database resets on restart. These balances are internal test units,
with six decimal places and an exact cap of 1,000,000. They cannot transfer
funds or mint chain tokens. Listings exchange test units for test units.

Set `QSTAMP_SANDBOX_ACCOUNTS` to a JSON array with entries containing `id`,
`role` (`issuer` or `member`), and a unique random base64url `token` of at
least 32 characters. Generate a token with
`node -p "require('node:crypto').randomBytes(32).toString('base64url')"`.
Deploy behind HTTPS if serving requests beyond loopback. Retain the database
and its SQLite WAL together or use a consistent SQLite backup. Restrict
filesystem access to the service account.

| Method and path | Access | Response |
|---|---|---|
| GET /api/status | Public | Environment, module capability statuses, economic targets, advisory model status |
| GET /api/ledger | Bearer | Own balance, own vault and relevant audit events, invoices and listings |
| POST /api/commands | Bearer | Committed sandbox receipt or validation error |

Commands accept a caller-supplied unique `id` and a `type`.
Amounts and prices are positive integer strings in raw units. Command
retries with identical inputs return the original receipt. Use only the
resource IDs from successful invoice/listing commands.

| Command | Fields |
|---|---|
| issue | recipient, amountRaw (issuer only) |
| transfer | recipient, amountRaw |
| deposit, withdraw, create-invoice | amountRaw |
| pay-invoice | invoiceId |
| list | amountRaw, priceRaw |
| buy, cancel | listingId |

## Evidence and open work

| Area | Evidence in this repository | Open acceptance items |
|---|---|---|
| Core, Vault, Pay and Market | SQLite atomicity, exact cap, authenticated HTTP commands, retry and concurrency checks, reopen recovery | Solana mint, real custody, ownership certificates, independent reserves, wallet integration and market liquidity |
| Quantum | Hybrid ML-KEM-768/X25519 key encapsulation with AES-256-GCM; paired Ed25519/ML-DSA and Ed25519/SLH-DSA signatures; six pinned NIST ACVP cases | Key custody, rotation and recovery; risk monitoring; quantum/hybrid optimization benchmarks; independent review |
| AI | Original bounded advisory model with synthetic evaluation, promotion thresholds and in-memory rollback | Production data, durable models, operational monitoring, recurring training, isolated repair and release gates |
| Bridge | Read-only Solana devnet and Zcash testnet evidence adapters and mocked reorganization and disagreement checks | Live dual-provider transaction verification, durable proof consumption and secure cross-chain settlement |
| Identity, Shield and API | Static sandbox bearer identities, bounded requests, scoped histories, security headers and rollback on rejected commands | User lifecycle, incident response, tested backups and restore drills, sustained load tests and independent review |
| Privacy, Factory and Governance | Dashboard identifies open modules | Zero-knowledge selective disclosure, asset lifecycle contracts, voting and capture protections |
| UI | English dashboard, sandbox forms and live local API integration | Production wallet connections, operational integrations and full accessibility review |
| Release and legal | No external npm packages; application package SBOM | Runtime/transitive inventory and licensing review, QSTAMP trademark clearance, regional legal review, on-chain contract and testnet deployment tests |

The Web Crypto hybrid suite is experimental in the tested Node runtime.
The cryptographic evidence is application-level and covers selected vectors.
The tests do not confer a FIPS module certification or establish Solana or
Zcash network-level post-quantum security.

Original project modules use Node.js built-ins. See
[Node.js licenses](https://github.com/nodejs/node/blob/v24.22.3/LICENSE) for
runtime components and the quantum fixture for its pinned NIST provenance.
The npm SBOM scope is the application dependency graph.

The financial model targets eventual revenue from settlement, asset creation,
market services and optional AI, security and verification services.
Sandbox receipts currently disclose a zero fee. No mandatory burn or
buyback is wired to the sandbox ledger. Production rates, expenses and
jurisdiction-specific obligations remain to be determined.
