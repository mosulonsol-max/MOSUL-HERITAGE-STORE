# Open industry and integration questions

These are testable gaps for QSTAMP's target merchant workflow, with no claim
that every competitor lacks a solution. An existing vendor feature may solve
a portion of each workflow under different assumptions.

| ID | Problem and impact | Current approaches and scope limit | QSTAMP hypothesis and falsification |
|---|---|---|---|
| GAP-01 | Payment finalized just before cancel, inventory reallocation or outage; buyer funds and fulfillment disagree | Payment references and transaction evidence identify the transfer; merchant systems own delivery and cancellations. [Solana Pay](https://solana.com/developers/docs/payments) | Durable intent, inventory release, explicit late-payment review. Replay finality, cancel, restart and fulfillment permutations; reject duplicate effects. |
| GAP-02 | Volatile quote and fee leave the merchant short | Swap engines return route and bounds. [Jupiter](https://developers.jup.ag/docs/swap) | Bind expected net, fee, input cap and destination; require live evidence of all legs in an approved swap. Same-token atomic transfers already demonstrated, two-asset flow open. |
| GAP-03 | Duplicate cross-chain proof or destination expiry after origin finality | Bridge and stablecoin protocols have their own finality and retry models. [CCIP](https://docs.chain.link/ccip), [CCTP](https://developers.circle.com/cctp) | Prove compensation, conservation and exactly-once posting in joint failure tests; chain evidence alone cannot credit a balance. |
| GAP-04 | Merchant payout rejected after buyer is debited | Providers offer distinct settlement, eligibility and reversal flows. [Stripe](https://docs.stripe.com/payments/stablecoin-payments), [PayPal](https://developer.paypal.com/docs/payouts/overview) | Preserve separate currency ledgers and provider IDs; require contracted sandbox retries, delays and reversal evidence. |
| GAP-05 | Advisory route increases customer cost or is unavailable mid-quote | Routing providers and classical policy offer different tradeoffs. [Jupiter](https://developers.jup.ag/docs/swap), [NEAR Intents](https://docs.near-intents.org/) | Accept advisory output only when valid and no more expensive than the current classical candidate. Run a paired benchmark and measure fallbacks. |
| GAP-06 | Retention and recovery expose payment records or lock out merchant | PQC libraries and custody vendors address different layers. [OQS](https://openquantumsafe.org/), [Fireblocks](https://developers.fireblocks.com/) | Test hybrid retention, restore, revocation and downgrade with production-equivalent keys. Verify disclosure and retention limits with counsel. |
| GAP-07 | Published model accuracy fails on actual merchant or adversarial data | Agent frameworks support integration; deployment data and evaluation are use-case specific. [Fetch.ai](https://www.fetch.ai/docs) | Obtain permissioned time-split labels, measure false releases, false declines, drift and latency. Preserve transaction authority outside the model. |
| GAP-08 | Exact coverage of rare compounded failures is unknown | Vendor documentation describes individual primitives. | Inject storage loss, ambiguous finality and stale quotes simultaneously. Publish replay seeds, missed scenarios and known bounds. |

## Prioritized validation backlog

Priority reflects potential customer loss, operational impact and usefulness
of a paired test. These are candidate opportunities, with partial remedies in
the cited source families.

| Rank | Failure or inefficiency | Impact | Existing approach / evidence to collect |
|---|---|---|---|
| 1 | Duplicate fulfillment during retry and provider callback | Commercial, security | Stripe payment idempotency; concurrent delivery and restart replay |
| 2 | Fiat payout returns after successful on-chain payment | Commercial | PayPal payout statuses; measure time to compensating action |
| 3 | Quote reprices before confirmation | Commercial | Jupiter and Raydium quote limits; compare actual delivered minimums |
| 4 | Provider or RPC outage coincides with ambiguous settlement | Security | Arc independent node verification; compare uncertain debit policies |
| 5 | Fee accounted for but merchant receives below contract | Commercial | Devnet atomic split receipt; compare matched paid invoices |
| 6 | Conflicting cross-chain finality evidence | Security | Circle CCTP and Chainlink CCIP; compare only matching chains and finality |
| 7 | Screening blocks legitimate customers | Commercial, security | Measure held-out false positives against deterministic baseline |
| 8 | Transaction metadata discloses counterparty links | Security | Zcash and Miden architecture; measure disclosure under common assumptions |
| 9 | Crash after payment and before fulfillment acknowledgment | Technical | Inject faults against isolated durable deployments; compare recovery times |
| 10 | Migration to PQ primitives silently weakens authentication | Security | Open Quantum Safe reference; test negotiated algorithms and refusal path |

See [source registry](COMPETITIVE-SOURCES.json) and [measured baselines](QSTAMP-VERIFIED-ADVANTAGES.md).

### Rank 1 implementation, 2026-12-10

[Stripe's Checkout guide](https://docs.stripe.com/checkout/fulfillment.md?ui=full-page)
documents concurrent retry and assigns once-per-payment fulfillment to the
merchant integration. This documents the integration requirement. External
delivery systems can implement their own durable deduplication.

QSTAMP's checkout journal now prevents assignment of a merchant's delivery
receipt to a second order in the same write transaction. An exact replay on
the original order returns the recorded result even if a dispute opened after
delivery. New deliveries still have to pass all eligibility checks. The index
supports existing databases, including historical rows. A receipt conflict is
rejected before a new association is written.

The new disk-backed regression fails against the prior code after restart.
On the fix it verifies one successful exact retry and zero duplicate receipt
assignments across two paid orders. A competitor comparison would require
matched payment callbacks, crash timing and external delivery confirmations.
The result demonstrates the journal behavior. External fulfillment remains a
separate integration contract.
