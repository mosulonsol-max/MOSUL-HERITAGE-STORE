# Payment acceptance evidence and outstanding tests

The current service verifies finalized, exact-amount, single-token
Devnet transfers. Matrix entries marked blocked are unimplemented product
flows or require external evidence. Unit fixtures do not count as live
swaps, hardware execution, or merchant demand.

| Scenario | Scope covered now | Remaining acceptance |
|---|---|---|
| Wallet unavailable, unsupported network or declined signature | API rejects unauthenticated access and evidence lacking the configured payer signer; wrong genesis fails closed | Wallet connector, reconnect on another device, decline and expiry UI |
| Quote moves, expires or cannot be supplied | Invoice timestamp and exact amount boundaries tested | Executable quote, price limits, expired quote refresh, unsupported asset, fee insufficiency, provider outage and double-blind combined tests with a swap |
| Wrong mint, account, sender, network, amount, program, precision or changed receiver | Negative fixtures for each field and for destination balance changes | Multi-asset and cross-network routing, actual fee-bearing tokens |
| Transfer pending, delayed RPC, conflicting data or dropped response | No finalized result, signature disagreement, transport error and recovery tested; independent wallet transfer verified on Devnet | Two-provider convergence inside the invoice verifier and browser resume state |
| Double click, different invoice or replay | Concurrent and repeated receipts, second invoice reuse, wrong merchant and second signature rejected | UI retries, duplicate real deposits and operator support workflow |
| Long outage, restart and backup | Local invoice restart recovery and separate Shield backup checks | Restore a stale invoice database from durable hosted storage and rescan the chain; combined outage after payment but before delivery |
| Changed price/account, canceled order or unavailable stock | Merchant destination and amount fixed per invoice; forged destination/amount refused | Stock holds, cancellation, accidental payment handling and merchant account-change UI |
| Merchant receives less than requested or fee leg fails | Balance-delta and integer-unit checks | Live atomic SOL-to-USDC conversion, exact net, explicit fee-recipient leg and rollback |
| Non-delivery, repeat delivery, disputes and refunds | Receipt recorded once | Delivery pipeline, idempotent fulfillment, support tracking, partial/full refunds and duplicate refund prevention |
| Account takeover and lost access | Shield holds, scope, backup and authentication checks in regression suite | End-to-end incident drill and independent review |
| Bank payout denied or returned | None in this release | Provider sandbox with payout initiation, late webhook, bank rejection, reversal, and fee reconciliation |
| Quantum result invalid, late or missing | Hybrid crypto boundary and simulation suites exist | Integrated router with fault injection and fallback; real quantum processor and identical classical benchmark |
| Merchant adoption and willingness to pay | Pilot criteria documented | Actual independent merchants and approved contact |

### Advisory routing regression

On identical net, fee and destination terms, the quote selector uses the
cheapest still-valid classical input as its cost ceiling for advice. It
rejects ambiguous provider IDs and snapshots approved fields before
requesting advice. Verified in test/checkout-release.test.mjs and the
competitive lab. This selection policy does not submit swaps or produce
a bank payout.
