import datetime as dt
from decimal import Decimal
from io import BytesIO
import json
import threading
import unittest
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from zipfile import ZipFile

from heritage_quotes import Rate, fixed_quote
from heritage_rehearsal import ASSET_ID, make_server


class RehearsalTest(unittest.TestCase):
    def test_rounding_and_reference_freshness(self):
        current = dt.datetime(2026, 12, 8, 12, tzinfo=dt.timezone.utc)
        quote = fixed_quote(100, "BTC", Rate("BTC", Decimal(3), current, "fixture"), now=current)
        self.assertEqual(quote["amount"], "0.33333334")
        quote = fixed_quote(100, "ETH", Rate("ETH", Decimal(3), current, "fixture"), now=current)
        self.assertEqual(quote["amount"], "0.333333333333333334")
        self.assertEqual(quote["expires_at_utc"], (current + dt.timedelta(minutes=5)).isoformat())
        with self.assertRaisesRegex(ValueError, "stale"):
            fixed_quote(100, "BTC", Rate("BTC", Decimal(3), current, "fixture"),
                        now=current + dt.timedelta(seconds=91))
        with self.assertRaisesRegex(ValueError, "match"):
            fixed_quote(100, "ETH", Rate("SOL", Decimal(3), current, "fixture"), now=current)

    def test_purchase_to_download_and_two_resales_http(self):
        server = make_server()
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        origin = f"http://127.0.0.1:{server.server_port}"
        def call(path, body=None, raw=False, allow=True):
            req = Request(origin+path, json.dumps(body).encode() if body is not None else None,
                          {"Content-Type": "application/json",
                           "Origin": origin if allow else "https://example.invalid"})
            try:
                with urlopen(req, timeout=5) as resp:
                    return resp.status, resp.read() if raw else json.load(resp)
            except HTTPError as e:
                return e.code, json.load(e)
        try:
            self.assertIn(b"Heritage", call("/", raw=True)[1])
            self.assertEqual(call("/demo/invoices", {"asset": "SOL"}, allow=False)[0], 403)
            owner = None
            for idx, (coin, expected) in enumerate((("SOL","0.333333334"),
                                                     ("BTC","0.00060000"),
                                                     ("ETH","0.024000000000000000"))):
                body = {"asset": coin, "alias": "RiverKeeper" if idx==0 else "DoNotPublish",
                        "public_consent": idx==0, "seller_owner_token": owner}
                if idx:
                    self.assertEqual(call("/demo/invoices", body | {"seller_owner_token": "wrong"})[0],403)
                status, invoice = call("/demo/invoices", body)
                self.assertEqual(status, 201, invoice)
                self.assertEqual(invoice["quote"]["amount"], expected)
                self.assertEqual(invoice["mode"], "simulation-only")
                data = {k:invoice[k] for k in ("invoice_id","demo_access")}
                self.assertEqual(call("/demo/simulate", data | {"demo_access": "wrong"})[0],403)
                status, outcome = call("/demo/simulate", data)
                self.assertEqual(status, 200, outcome)
                self.assertEqual(outcome["status"], "simulated_paid")
                owner = outcome["demo_owner_token"]
                self.assertEqual(call("/demo/simulate", data)[0], 400)
                status, delivered = call(outcome["demo_download"], raw=True)
                self.assertEqual(status, 200, delivered)
                self.assertIn(b"HERITAGE TEST ONLY", ZipFile(BytesIO(delivered)).read("README.txt"))
                self.assertEqual(call(outcome["demo_download"])[0], 403)
            public = call(f"/ownership/{ASSET_ID}")[1]["events"]
            self.assertEqual([e["currency"] for e in public], ["SOL","BTC","ETH"])
            self.assertEqual([e["public_alias"] for e in public], ["RiverKeeper",None,None])
            self.assertNotIn(owner, str(public))
            self.assertNotIn("DoNotPublish", str(public))
        finally:
            server.shutdown()
            worker.join()
            server.server_close()
