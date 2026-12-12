# TELORITH — OKX listing readiness dossier
Review date: 2026-12-12. Internal submission preparation only; no application submitted or approval implied.

Official guidance: https://www.okx.com/en-gb/help/how-can-i-get-my-project-listed-on-okx (updated 2026-08-26).
Application: https://www.okx.com/token-listing-apply

## Identity and evidence
TELORITH (TLRTH), Solana SPL. Mainnet mint: `2uSB2pWU3PUPbtRdSwKT3x2udAD1WFcqZNJAXsoxArwp`.
On December 12, 2026, Solana Mainnet finalized RPC returned 1,000,000 units
at 6 decimals and null mint and freeze authorities. The
[successful issuance transaction](https://solscan.io/tx/2GLSts6MbofXZmWSPCH88N2Gh1uneGb42TtF7LRqS4ihdrxboCSFsYmJxyFDGaJz)
at slot 480296024 recorded initial balances of 100,000 and 900,000 units.
Current balances, circulating supply methodology, pool reserves and LP custody
require separate reconciliation.

The [TLRTH/USDC Raydium pair](https://dexscreener.com/solana/2tq772sbzszl2k3zcdgwbxtbxaetgseuvf19yfgzeyqm)
was identified by the exact mint. This confirms a DEX venue exists and carries
no conclusion about listing, trade size or liquidity availability on OKX.

## Listing gates
| Gate | Status | Required evidence |
|---|---|---|
| Project overview | Draft | Update whitepaper from proposed identity to issued token, with explicit evidence scope |
| Public metadata | Partial | Render deploy 026267114a32b90cb538fe85d4f08cf676f0d2ba live; local HTTP PNG/JSON test passed. Verify external HTTPS and finalized metadata URI update from treasury wallet |
| Tokenomics | Partial | Current holders, circulating supply methodology, treasury distribution and vesting policy |
| Security | Partial | [Devnet SDK audit](evidence/devnet-sdk-remediation.json) and [root and signing build audits](evidence/telorith-signing-build.json) returned zero npm findings. Complete independent review of production scope and the open security acceptance cases. |
| Product utility | Open | Distinguish sandbox and Devnet tests from live customer usage; actual token utility not established |
| Ecosystem metrics | Open | Timestamped liquidity, volume, organic users, market share/TVL if applicable; do not invent figures |
| Competitors | Open | Evidence-based comparison without claims of unverified leadership |
| Team and funding | Open | Owner-approved biographies, entity and contact, verifiable financing, capital allocation and backing |
| Liquidity | Open | Verified pool address, reserves, LP ownership/withdrawal policy and approved budget; no wash trading |
| Compliance | Open | Jurisdiction-specific qualified counsel, trademark review and MiCA documentation if relevant |
| OKX DEX | Open | Live two-way quote using exact mint; no trade without separate approval |
| OKX CEX | Not submitted | Complete factual application after internal review; OKX alone decides approval |

Do not represent market capitalization as cash, test accounts as customers, simulations as production service, or target price as guaranteed. No private keys, seed phrases, fund movement, reissuance, pool creation, or public sale authorized by this dossier. Keep HERITAGE untouched.

## Owner acceptance policy — 2026-12-12
Every gate above and every applicable open or partially verified control in SECURITY-VULNERABILITY-REGISTRY.md, MASTER-ACCEPTANCE-MATRIX.md, TELORITH-WHITEPAPER.md and TELORITH-TOKENOMICS.md is mandatory for internal listing readiness, even when not explicitly required by OKX. No optional, deferred, waived or assumed pass. Each gate requires dated reproducible evidence, source/commit, test scope, expected and observed results, and reviewer where independence is required. Failed or unverified gates remain open. Applicability exclusions require documented rationale and owner approval; external approvals and legal findings must be authentic, not simulated. No submission until all internal gates pass and owner authorizes the final dossier. Exchange approval and live centralized trading are subsequent externally controlled outcomes, not pre-submission gates. No spending or wallet signing inferred from this policy.
