# Heritage checkout and ownership laboratory

Heritage is the site identity. Mosul is its founding collection. Existing
MOSUL token, immutable proofs, signed terms and historical IDs stay intact.

Run the loopback-only UI:

```sh
python sale-service/heritage_rehearsal.py 8765
# Open http://127.0.0.1:8765 on the same computer.
```

The browser demo uses synthetic prices and receipts. It does not display a
merchant address, use a wallet, send funds, or deploy a public payment API.
Choose native SOL, BTC or ETH before quoting. A quote locks the selected asset,
the exact integer base-unit amount, the source, and the expiry. Round upwards
once, after converting the displayed USD reference. The public Coinbase
Exchange adapter provides timestamped read-only reference prices independently
of the test fixture, not a swap, executable exchange rate, or settlement rail.

The optional local chain integration runs real signed transfers on isolated
test implementations, then verifies amount, recipient and settlement evidence
before recording a sale and delivering the test ZIP:

```sh
# Install solders and eth-tester[py-evm] in a test-only Python environment.
python sale-service/local_native_rehearsal.py --bitcoin-bin /path/to/bitcoin/bin
```

This harness runs one primary purchase in SOL using LiteSVM, a resale in BTC
with six Bitcoin Core regtest confirmations, and a second resale in ETH on a
private PyEVM ledger. It uses no mainnet funds, no public testnet and no store
deliverables. The history API publishes an alias only with buyer consent;
internal owner IDs and payment evidence stay private. The registry records
transfers completed through an integrated checkout, not external transfers,
copyright, or an NFT title transfer.

Production remains locked. Before enabling any native currency, configure an
eligible merchant settlement method and designated receiving address per
network, use independent chain/provider finality, handle chain reorgs and
late/underpayments, and verify the product package and seller terms. Do not
connect the loopback simulator to production or treat its test receipts as
real sales.
