# Genesis payment-to-delivery integration test

Run: `cd sale-service && PYTHONPATH=. python -m unittest discover -s tests -q`.

The local HTTP server loops over SOL/BTC/ETH, creates a USD 100 invoice, verifies
a native-format RPC receipt, records the one-of-one sale once, and downloads the
same private AES-GCM encrypted fixture ZIP after validating both hashes. Nothing
leaves loopback or broadcasts any funds. The test injects its own trusted
observation, rate and RPC responses, disposable encryption key, and logged-in
buyer fixture. It checks prepayment and unauthenticated download rejection,
wrong/stale receipt rejection, duplicate confirmation and exclusion of competing
orders. Do not publish the test server as a public merchant endpoint.

Production requires a genuine trusted chain watcher, wallet compatibility and
quote validation, a fully authorized encrypted collector package for the exact
approved terms, seller/settlement review, and a verified end-to-end test against
the deployed service without using customer funds.
