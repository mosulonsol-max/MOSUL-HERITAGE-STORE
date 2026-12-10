# Threat model and boundaries

Protected assets: finalized payment evidence, fixed supply, merchant
settlement destinations, checkout capabilities, refund authorizations, stored
secrets, model versions and release integrity.

| Boundary | Threat and control | Evidence or gap |
|---|---|---|
| Buyer to checkout | Retry, duplicate transfer, disclosure through tracking secret; require proof and scoped capability | Replay and resume tested locally; production browser flow pending |
| Merchant to settlement | Changed destination, stale quote, overpayment, premature delivery; attach immutable invoice conditions and measured payment | Same-mint Devnet proof; live two-asset and bank flows pending |
| RPC and providers | Inconsistent or stale finality, rate limit, outage; fail closed on disagreement | RPC consensus regression; durable cross-chain compensation pending |
| Database to restored service | Old snapshots, missing irreversible transfer, duplicate fulfillment | Local restart/replay checks; hosted recovery drill required |
| Advice to signer | Untrusted model and content, more expensive proposal, quote mutation, ambiguous IDs | Cheapest-route and snapshot regression; advisory data cannot authorize transfers |
| Key storage and migration | Compromise, downgrade, recovery errors, HNDL, timing leakage | Selected hybrid negative/KAT evidence; external review and key boundary tests pending |
| Merchant to bank or bridge | Incomplete finality, chargeback, liquidity deficit, redemption loss | Provider sandbox and approved jurisdiction needed |
| Build and release | Dependency tampering, divergent tree, unauthorized deployments | Pin lockfiles, dependency and license checks; independent release review remains open |

Compound test contract: simulate RPC failure, recovery from an old snapshot
and retry; no payout, delivery or refund may be duplicated. An unexplained
state stays under review. External security review should be scoped to owned
components and approved test environments.
