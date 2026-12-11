# TELORITH direct mainnet preparation — 2026-12-11

Owner requests direct launch preparation without a public beta. Existing Devnet evidence is reusable only within its recorded scope; see MAINNET-REVIEW.md. Legacy Devnet SDK has recorded advisories; do not use it for mainnet signing. No new tests executed in this revision.

## Issuance manifest
Network: Solana mainnet-beta (proposed). Standard: SPL Token (proposed). Name TELORITH, symbol TLRTH, decimals 6. Total raw supply 1000000000000; founder raw allocation 100000000000; remaining raw allocation 900000000000. Founder allocation approved; remaining allocation and custody not yet approved. Proposed distribution for review only: public sale reserve 500000, development 200000, liquidity reserve 150000, partnerships 50000. No automatic sale, transfer or vesting. Target initial price USD 1, not guaranteed.

## Required inputs
Verified public founder address, verified public treasury address and custody policy, public fee payer address, approved fee ceiling, metadata URI and content hash, official trademark clearance, jurisdiction-specific written legal review, approved public disclosures and independent review of issuance tooling. Never request private keys or seed phrases.

## Transaction preparation and acceptance
Use reviewed current tooling, verify network genesis and program IDs, check recipient token account ownership, calculate rent and network fees from live RPC, construct exact unsigned instructions for mint initialization, recipient accounts, minting allocations and authority removal. If atomic issuance is not feasible, document intermediate authority risks and stop conditions. Simulate exact transaction(s) and independently review instruction list, raw amounts and signers. Require owner approval and local signature before submission. After finalization verify mint, decimals, supply, balances, metadata and revoked authorities independently. No pool creation or public sale until separate legal and liquidity approvals. Do not use project runtime or hosted service for signing.

## Status
Preparation document only. No actual unsigned transaction, simulation, issuance, funding or deployment performed. No change outside stamp-protocol. Existing application identifiers remain unchanged. No public launch authorization inferred from approval to prepare.

## Evidence implementation — 2026-12-11

The owner has specified the 90% allocation to the project treasury. Internal
treasury distribution is still unapproved. Keep the real recipient addresses
and any signature receipts out of the repository. The new wallet-proof CLI
creates an expiring sign-message challenge requiring no transaction signature.
Its successful verification is evidence of control of the challenged key,
not approval to move funds. For multisig or program custody, independently
verify the governing signers, threshold and authority instead.

The release-check module validates exact finalized allocation and authorities
on normalized receipt data. It has no RPC write path. An independent chain
review must still verify token program, associated accounts, metadata and
actual signatures. This is an issuance preflight, not an unsigned transaction.
[Whitepaper draft](TELORITH-WHITEPAPER.md) · [Cost screen](TELORITH-LIQUIDITY-REVIEW.md)
