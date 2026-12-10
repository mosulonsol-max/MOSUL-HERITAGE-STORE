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
| GET, POST /api/factory | Bearer | Asset registry and scoped balances, or a factory command receipt |
| GET, POST /api/governance | Bearer | Recent proposals and ballot totals, or the updated proposal |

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

Factory creation requires the issuer role. POST `create-asset` with
`id`, `assetId`, `symbol`, `name`, `decimals`, `maxSupplyRaw`, and
`mintAuthority`. The assigned account may submit `mint-asset` with
`id`, `assetId`, `recipient`, and `amountRaw`. The issuer who created
an asset may permanently freeze its issuance using `freeze-asset` with
`id` and `assetId`. Factory balances are internal test units.

Governance members may POST `propose` with `id`, `title`, `description`
and a deadline in Unix milliseconds, or `vote` with proposal `id` and
`choice` (`yes`, `no`, or `abstain`). Each member votes once per proposal.
The sandbox uses a majority-member quorum and a 50.01% approval threshold
among decisive votes. Outcomes are advisory. Persisted governance policy is
fixed to the configured membership, independently of authentication token rotation.

## Evidence and open work

| Area | Evidence in this repository | Open acceptance items |
|---|---|---|
| Core, Vault, Pay and Market | SQLite atomicity, exact cap, authenticated HTTP commands, retry and concurrency checks, reopen recovery | Solana mint, real custody, ownership certificates, independent reserves, wallet integration and market liquidity |
| Quantum | Hybrid ML-KEM-768/X25519 key encapsulation with AES-256-GCM; paired Ed25519/ML-DSA and Ed25519/SLH-DSA signatures; six pinned NIST ACVP cases and a classical QAOA simulation study | Key custody, rotation and recovery; risk monitoring; larger optimization studies; independent review |
| AI | Original bounded advisory model with synthetic evaluation, promotion thresholds and in-memory rollback | Production data, durable models, operational monitoring, recurring training, isolated repair and release gates |
| Bridge | Read-only Solana devnet and Zcash testnet evidence adapters and mocked reorganization and disagreement checks, plus live Solana Devnet finalized transaction agreement | Live Zcash verification, durable proof consumption and secure cross-chain settlement |
| Identity, Shield and API | Static sandbox bearer identities, bounded requests, scoped histories, security headers and rollback on rejected commands | User lifecycle, incident response, tested backups and restore drills, sustained load tests and independent review |
| Factory and Governance | Local asset registration, capped minting, immutable terms and freezes; durable proposals and single ballots with concurrent tests | Solana Asset Factory contracts, tokenized certificates and governance execution and capture protections |
| Privacy | Dashboard identifies open module | Zero-knowledge proofs and selective disclosure |
| UI | English dashboard, sandbox forms and live local API integration | Production wallet connections, operational integrations and full accessibility review |
| Release and legal | No external npm packages; application package SBOM | Runtime/transitive inventory and licensing review, QSTAMP trademark clearance, regional legal review, on-chain contract and testnet deployment tests |

Run `node scripts/quantum-benchmark.mjs --verify` to reproduce the study. The small synthetic QAOA simulation evaluates solution quality and sampling probability on a classical CPU.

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

## Release evidence and regulatory review

Run the local throughput check with `node scripts/load-check.mjs`. Run the
read-only deployment smoke check with `node scripts/smoke.mjs <origin>`.
The browser check uses external QA tools with Playwright available to Node and
a Chromium executable selected by `QSTAMP_CHROMIUM_PATH`. Execution logs in
`evidence/` specify their scope. The package audit does not cover the Node.js
runtime or independently installed browser tooling.

QSTAMP uses an independent project identity in development. Quantstamp
already provides services in blockchain security. The overlap in wording and
field requires professional clearance before public branding or commercial use.
Check the Iraqi trademark registry and relevant foreign registries, including
[USPTO](https://www.uspto.gov/trademarks/search) and WIPO, for exact and
confusingly similar names, classes, territories, and existing market use.
The product slogan and name remain provisional pending review.

Map the operating entity, customer jurisdictions and each service's role in
custody, exchange, payment processing, issuance and financial promotion.
Counsel must assess any licensing and registration, AML/CFT, sanctions,
travel-rule, privacy, consumer protection and reporting obligations by
jurisdiction. The [Central Bank of Iraq statement](https://cbi.iq/news/print_news/1866)
warns about dealing in digital currencies. Verify current Iraqi rules and any
applicable restrictions with local counsel before commercial operation. The [FATF virtual asset guidance](https://www.fatf-gafi.org/en/publications/fatfrecommendations/documents/guidance-rba-virtual-assets-2021.html) describes licensing, registration, and AML/CFT considerations for VASPs.

## Quantum, AI, Bridge and Shield operations

These workflows operate on sandbox state. Set `QSTAMP_DB` to a private
SQLite path on a persistent volume to retain the model, bridge reservations
and incident history. The default runtime uses ephemeral in-memory storage.
The free hosted service does not supply durable storage.

| Method and path | Access | Operation |
|---|---|---|
| GET /api/risk | Issuer | Advisory model revision and promotion history |
| POST /api/risk | Issuer | Score the four normalized features `amountAnomaly`, `transactionVelocity`, `authenticationAnomaly` and `policyViolations` |
| GET /api/bridge | Issuer | List up to 50 evidence reservations for the authenticated issuer |
| POST /api/bridge | Issuer | `consume` or `revalidate` using `type`, `chain`, and `transactionId`; include `blockId` for Zcash consumption |
| GET /api/shield | Issuer | Incident hold state and recent incident events |
| POST /api/shield | Issuer | Set `{"held":true}` to pause new sandbox mutations, or `{"held":false}` to resume |

**Quantum.** Operate `scripts/quantum-keys.mjs` against a separate private
database and a file containing 32 random bytes with permissions 0600.
Local operators can create, rotate and revoke versioned signing keys.
The online registry protects private records at rest; keep its storage key
separate from its database and offline recovery key. A sealed public
verification history preserves previous signatures through recovery, while
fresh signing keys are issued. Use the corresponding `kem-*` commands
for encryption recipients. Rotation retains retired decrypt-only keys
within the recovery window, and revocation ends use immediately. Pin the recovery digest independently and
use an empty target database. These are application keys, separate from
Solana, Zcash, and production custody keys.

**AI.** Use `node scripts/risk-lifecycle.mjs status DATABASE` or replace
`status` with `history` or `rollback`. The `evaluate` command takes
`DATABASE DATASET.json`; `retrain` takes
`DATABASE TRAINING.json VALIDATION.json`. Provide held-out labeled data
with distinct observation IDs and groups. The engine stores promotion
decisions and previous model state rather than source observations. A
failed candidate leaves the incumbent active. Automatic production
training and code changes remain outside this advisory workflow.

**Bridge.** The service defaults to Solana Devnet public RPC with Solana
and OnFinality. Set `QSTAMP_BRIDGE_PROVIDERS` to a JSON object with chain
names and arrays of two to five independently controlled RPC operators.
Each entry accepts `id` and `endpoint`; Zcash additionally accepts
`authorization`. Supported keys are `solana-devnet` and
`zcash-testnet`. Configure only trusted endpoint origins. A reservation
remains single-use even if the observation later becomes unconfirmed or
the block changes. Its result provides evidence only and grants no funds
or cross-chain credit. Live Solana persistence and revalidation evidence
is under `evidence/`. Zcash quorum requires a second independent testnet
operator.

**Shield.** Check the issuer incident history before resuming a hold. The
failed authentication limiter is process-local and records threshold
events without addresses, tokens or request bodies. To take a consistent
backup, run `node scripts/shield-backup.mjs LIVE.sqlite NEW.sqlite`.
The command verifies SQLite integrity and creates the destination with
private permissions, leaving an existing destination intact. Restore into
an offline sandbox and verify its balances and hold state before serving
requests. Independent penetration testing and external monitoring remain
release gates.

### Link a Solana mint to the dashboard

Set `QSTAMP_MINT_ADDRESS` to the QSTAMP mint address and
`QSTAMP_MINT_NETWORK` to `devnet` or `mainnet-beta`. The read-only
`GET /api/mint` verifies the network genesis, SPL Token ownership,
finalized mint account, six decimals, revoked mint authority and a
current supply at or below the sandbox cap of one million. A lower
current supply may result from burns or lower initial issuance. The
read does not establish historical initial issuance, custody, or
settlement. The on-chain supply display and sandbox ledger are distinct.
Only configure a mint address independently authenticated as QSTAMP.

### Devnet invoice verification

With the Devnet mint configured, set
`QSTAMP_DEVNET_INVOICE_DESTINATION` to the merchant's existing token account.
Issuer-authenticated `POST /api/devnet-invoices` accepts
`{"type":"create","payer":"ADDRESS","amount":"1000000"}` to create an invoice
with one QSTAMP in six-decimal raw units. Send an SPL `transferChecked` from
the declared payer and include the returned reference as a Memo Program
instruction. Submit `{"type":"verify","reference":"REFERENCE","signature":"SIGNATURE"}`
to verify and record a finalized payment. The matching GET lists the
issuer's latest invoices. Supply `QSTAMP_DB` for restart durability.
See [release and pilot criteria](LAUNCH-READINESS.md).

### Devnet checkout, fulfillment and refunds

The issuer can set available stock and reserve one unit against an existing
unpaid invoice at `POST /api/devnet-checkout`. Reservation takes
`{type:"reserve",reference,sku,buyerKey}`. Generate the optional buyer
handoff out of band using 32 random bytes encoded as base64url. The relay
uses the supplied secret as a capability and stores only its digest.
A second device can call `POST /api/devnet-checkout/resume` with
`{type:"resume",reference,buyerKey}` to recover the payment state without
a merchant bearer token. Keep the capability out of URLs and public logs.

An issuer can cancel an unpaid reservation, inspect an order, record a
fulfillment reference, or resolve a dispute. Fulfillment recording
requires a verified payment and returns the original result on repeat.
If verified payment follows cancellation, review the funds as a separate
case. A buyer holding the capability can open a dispute after payment.
The ledger records fulfillment references and does not send products.

Use `request-refund` on the Devnet invoice API with invoice reference,
unique requestId, raw amount and buyer token-account destination. The
merchant signs a separate refund transfer using the returned reference
as the memo. Use `verify-refund` with the refund reference and signature
to confirm a finalized return from the original merchant token account
to a token account owned by the original payer. The summed requested
refunds cannot exceed the invoice, and each proof is single-use.
The hosted service never signs a refund on a merchant's behalf.

Restore verification on a copy of the last verified SQLite backup:
submit the original transaction signatures again and reconcile
outstanding delivery and refund actions separately. Free Render hosting
is ephemeral. Production persistence and an authenticated payment event
feed are separate deployment dependencies.

`src/payment-route-policy.mjs` is an isolated acceptance component for
quote bounds and advisory selection fallback. It does not execute a
swap, sign a payment, obtain a bank quote, or call a quantum processor.

### Heritage direct-to-wallet checkout (simulation)

The UPSE simulation supports opt-in `mode: 'direct'` when the input and output
assets are identical. A direct quote must route the entire invoice amount in
one leg to the merchant destination with no intermediary fee or second payout.
A wallet's network fee is separate. One independently verified transfer is
recorded as both deposit and settlement in a single committed ledger update.
The same proof cannot be used for a different invoice. Conversion remains a
distinct flow.

This is not a public payment endpoint. Before enabling checkout, bind each
invoice to the seller-approved destination on the correct native network, plug
in durable live-verification adapters, and independently verify the original
download after verified settlement. Expired invoices and late payments still
require reconciliation before one-of-one inventory can be released.
