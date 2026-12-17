# QSTAMP to Heritage sandbox replay

This exercise uses a past confirmed Solana Devnet transfer, not a new debit or
payout. Two public providers independently serve the signed transaction. The
rehearsal restores the documented **unpaid** invoice in an isolated SQLite
database, reserves test stock through QSTAMP's real local HTTP API, verifies
the on-chain transaction, then lets a separate test checkout retrieve a
fixture ZIP only after QSTAMP reports a matching settlement. It verifies
duplicate input, wrong buyer, invalid confirmation and restart recovery. The
test HTTP checkout is not the deployed Heritage application. Do not point the
runner at a real wallet, database, delivery file or payment endpoint.

Reviewed QSTAMP commit: `f3c78cca329c283149fb7948f10ce113cc59d56f`.
Solana Devnet slot: `531135183`.

Run with Node 24 and Python 3.12+; use an isolated machine and disposable dirs.
From this experiment directory:
```sh
QSTAMP_DIR=/absolute/path/to/checkout/of/qstamp/stamp-protocol
TEMP=$(mktemp -d)
python collect-devnet-evidence.py "$QSTAMP_DIR" "$TEMP/chain.json"
python - "$TEMP/fixture.zip" <<'PY'
import sys
from zipfile import ZipFile
with ZipFile(sys.argv[1], 'w') as z:
    z.writestr('NOT-FOR-SALE.txt','Devnet checkout fixture. No payment, artwork transfer, or rights granted.')
    z.writestr('test-art.svg','<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path d="M5 59 L32 5 L59 59 Z" fill="#246a64"/></svg>')
PY
node replay-heritage.mjs "$QSTAMP_DIR" "$TEMP/chain.json" "$TEMP/fixture.zip"
rm -f "$TEMP/chain.json" "$TEMP/fixture.zip"
rmdir "$TEMP"
```

The observed download digest in the saved result is for that run's archived
ZIP; ZIP timestamps may differ. Each run compares the entire received ZIP to
its own fixture bytes. A pass does not establish a new buyer-authorized
payment, production routing to SOL/BTC/ETH wallets, or delivery of the
original work.
