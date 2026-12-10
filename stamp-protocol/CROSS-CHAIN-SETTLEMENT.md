# Settlement

UPSE persists separate quoted, paid and settled states. A simulation provider
receives the invoice ID as a stable payout idempotency key. A separate
network-adapter call must report finalized evidence with matching network,
asset, exact amount, recipient and invoice reference before a payout is
recorded. Canonical proof IDs are consumed transactionally per network.
The retry fixture retains provider state while restarting the merchant
engine. Live rails, production provider idempotency and reorg handling,
refunds and durable compensation remain open.
