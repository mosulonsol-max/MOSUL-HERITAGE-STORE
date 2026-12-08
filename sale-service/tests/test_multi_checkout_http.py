"""Isolated buyer-facing HTTP rehearsal with no blockchain calls or real payments."""
import base64
import datetime as dt
import decimal
import json
import tempfile
import threading
import unittest
from io import BytesIO
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from zipfile import ZipFile

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

import server
from auction import AuctionConfig, create_bid_challenge, submit_bid, usd_raw
from core import MEMO_PROGRAM, SUPPORTED_PAYMENT_ASSETS, b58encode, connect, utc_now

ORIGIN = "https://example.invalid"
MERCHANT = b58encode(bytes([9]) * 32)
SIGNATURE = b58encode(bytes(range(64)))


class MultipleAssetCheckout(unittest.TestCase):
    def test_supported_assets_reach_delivery_independently(self):
        for asset in ("USDC", "MOSUL"):
            with self.subTest(asset=asset), tempfile.TemporaryDirectory() as folder:
                self.rehearse(folder, asset)

    def rehearse(self, folder, asset):
        db_path = Path(folder) / "checkout.sqlite3"
        private = Ed25519PrivateKey.generate()
        buyer = b58encode(private.public_key().public_bytes(
            serialization.Encoding.Raw, serialization.PublicFormat.Raw))
        terms = server.PRODUCT.terms_sha256
        now = utc_now()
        cfg = AuctionConfig("isolated-test", now-dt.timedelta(minutes=5),
                            now-dt.timedelta(minutes=1), usd_raw("100"), usd_raw("10"))
        pack = BytesIO()
        with ZipFile(pack, "w") as archive:
            archive.writestr("fixture.txt", "Synthetic test delivery")
        sign = lambda message: base64.b64encode(private.sign(message.encode())).decode()
        with connect(db_path) as db:
            bid_time = now-dt.timedelta(minutes=2)
            bid = create_bid_challenge(db, cfg, buyer, "100", terms, bid_time)
            submit_bid(db, cfg, bid["challenge_id"], sign(bid["message"]), bid_time)

        with patch.multiple(server, SALES_ENABLED=True, DB_PATH=db_path, AUCTION=cfg,
                            ALLOWED_ORIGIN=ORIGIN, MERCHANT_WALLET=MERCHANT,
                            DELIVERY_SECRET="local-test-secret-only" * 3,
                            DELIVERY_PACKAGE_BYTES=pack.getvalue()), patch.object(
                                server, "mosul_usd_quote", return_value={
                                    "price_usd": "0.02", "quoted_at": now.isoformat(),
                                    "source": "fixture", "pair_address": "fixture",
                                    "liquidity_usd": "1000",
                                }) as quote, patch.object(server, "MainnetRpc") as rpc:
            http = server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
            thread = threading.Thread(target=http.serve_forever, daemon=True)
            thread.start()
            try:
                def call(path, body=None, raw=False):
                    req = Request(f"http://127.0.0.1:{http.server_port}" + path,
                                  json.dumps(body).encode() if body is not None else None,
                                  {"Origin": ORIGIN, "Content-Type": "application/json"})
                    try:
                        with urlopen(req, timeout=5) as response:
                            return response.status, response.read() if raw else json.load(response)
                    except HTTPError as exc:
                        return exc.code, json.load(exc)

                self.assertEqual(call("/auction")[1]["payment_assets"], ["USDC", "MOSUL"])
                selection = dict(payment_asset=asset, buyer_wallet=buyer,
                                 idempotency_key="isolated-winner-order",
                                 accepted_terms_sha256=terms)
                self.assertEqual(call("/orders/challenge", selection | {"payment_asset": "BTC"})[0], 400)
                status, challenge = call("/orders/challenge", selection)
                self.assertEqual(status, 200, challenge)
                self.assertIn(f"Payment asset: {asset}", challenge["message"])
                request = selection | {"challenge_id": challenge["challenge_id"],
                                       "signature_base64": sign(challenge["message"])}
                other = "MOSUL" if asset == "USDC" else "USDC"
                self.assertEqual(call("/orders", request | {"payment_asset": other})[0], 400)
                status, order = call("/orders", request)
                self.assertEqual(status, 200, order)
                self.assertEqual(order["asset"], asset)
                self.assertEqual(quote.call_count, int(asset == "MOSUL"))
                mint, program, decimals = SUPPORTED_PAYMENT_ASSETS[asset]
                self.assertEqual(order["mint"], mint)
                self.assertEqual(order["amount_raw"], int(decimal.Decimal("100") /
                    decimal.Decimal("0.02" if asset == "MOSUL" else "1") * 10 ** decimals))
                self.assertEqual(call("/orders/challenge", selection | {"payment_asset": other})[0], 400)
                amount = order["amount_raw"]
                def tx(token):
                    def balance(index, owner, quantity):
                        return {"accountIndex": index, "owner": owner, "mint": token,
                                "programId": program, "uiTokenAmount": {"amount": str(quantity)}}
                    return {"blockTime": int(now.timestamp()), "meta": {"err": None,
                             "preTokenBalances": [balance(0, MERCHANT, 0), balance(1, buyer, amount)],
                             "postTokenBalances": [balance(0, MERCHANT, amount), balance(1, buyer, 0)]},
                            "transaction": {"message": {"accountKeys": [buyer, order["reference"]],
                             "instructions": [{"programId": MEMO_PROGRAM, "parsed": order["memo"]}]}}}
                confirm_path = f"/orders/{order['id']}/confirm"
                confirmation = {"claim_secret": order["claim_secret"], "signature": SIGNATURE}
                rpc.return_value.transaction.return_value = tx(SUPPORTED_PAYMENT_ASSETS[other][0])
                self.assertEqual(call(confirm_path, confirmation)[0], 400)
                rpc.return_value.transaction.return_value = tx(mint)
                status, receipt = call(confirm_path, confirmation)
                self.assertEqual(status, 200, receipt)
                self.assertEqual(receipt["status"], "paid")
                status, received = call(receipt["download_url"], raw=True)
                self.assertEqual(status, 200)
                self.assertEqual(received, pack.getvalue())
            finally:
                http.shutdown()
                thread.join()
                http.server_close()
