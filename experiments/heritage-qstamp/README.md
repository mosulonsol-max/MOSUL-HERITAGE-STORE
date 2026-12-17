# Heritage ↔ QSTAMP: staged checkout contract

This experiment is not imported by the storefront or either payment server.
It does not enable checkout, send funds, grant token approval, or change fees
or independently authorized settlement routes. The signed Genesis reference
price remains USD 100.00.

## Buyer experience

1. Heritage creates a unique order for the selected artwork. QSTAMP returns
   the eligible payment options with the exact buyer total, fees, network
   and expiry. Show no method that isn't enabled for the buyer's location
   and supported by the operating provider. Buying art must not require the
   buyer to acquire QSTAMP tokens.
2. The buyer reviews and confirms once. If QSTAMP converts funds, show the
   terms of conversion and use one of the seller's separately approved
   native SOL, BTC or ETH settlement wallets; never use a test mint or a
   replacement destination. No cards, bank rails, or swaps are implied.
3. Show pending while confirmation is in progress. Heritage independently
   verifies the payout to the approved wallet before it issues the
   purchase receipt and unlocks the original artwork. A redirect, buyer
   payment alone, QSTAMP sandbox receipt, or an unverified event cannot
   unlock the original.

## State ownership and release bar

- Heritage owns inventory, the order, the original and ownership history.
  QSTAMP owns source payment, any conversion and settlement. Use a stable
  order ID, idempotency keys, and one distinct, verifiable payout per order.
- Authenticate provider events, store their IDs durably and verify the
  actual final chain transaction against the approved order. Commit unique
  payout consumption, ownership and delivery eligibility atomically.
- Reconcile cancellations, stale quotes, missing or duplicate callbacks,
  delayed payout, late funding and refund disputes before making an
  abandoned one-of-one order available to a second buyer. Do not retry an
  unknown payment by charging again; don't grant two deliveries.
- Before production: support an authenticated persistent merchant service,
  validate each approved channel and applicable operation/processing rules,
  and demonstrate wallet confirmation → verified payout → exact original
  download on isolated funded test infrastructure, with restart recovery.
  Keep sandbox credentials, records and funds separate from live settings.

## Current reviewed capabilities

QSTAMP's hosted status says Sandbox. Its Devnet checkout can reserve and
release test stock, record a settled Devnet transfer, and record a delivery
reference; it does not deliver artwork itself. Its routing policy evaluates
mock quotes, not actual swaps or card/bank payouts. The staged test contract
checks the receipt boundary using existing Heritage network verifiers with
test data; it does not pretend QSTAMP publishes these production events now.

From the repo root:
```sh
PYTHONPATH=sale-service:sale-service/tests python -m unittest discover -s experiments/heritage-qstamp -v
```
