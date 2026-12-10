# HERITAGE integration evidence

The fixture in [UPSE tests](test/upse.test.mjs) creates a synthetic order,
discovers a two-leg simulated BTC → USD → SOL offer, verifies mock deposit
evidence and rejects delivery before payout. It loses the payout response,
reopens the QSTAMP journal, retrieves the same simulated payout and performs
one fixture delivery. A second merchant requests an ETH quote via the same
interface. The real store, blockchain and banking services are outside this
test. A separate integration change is required for the production store.
