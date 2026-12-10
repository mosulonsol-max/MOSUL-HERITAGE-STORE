from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from decimal import Decimal
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from zipfile import ZipFile

from direct_genesis import GenesisOrderBook, NotAvailable
from heritage_quotes import Rate
from native_payment_receipts import Unverified

TERMS = "a"*64
NOW = datetime(2026,12,8,14,0,tzinfo=timezone.utc)
BUYER = "buyer_single_0123456"
WALLET = "0x" + "8"*40
TX = "0x" + "b"*64


def package(content):
    out = BytesIO()
    with ZipFile(out, "w") as z:
        z.writestr("collector.txt", content)
    return out.getvalue()


class DirectOrderTests(unittest.TestCase):
    def setUp(self):
        self.tmp = TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name)/"book.db"
        self.zip = package("fixture only")
        self.ready = True
        self.orderbook = self.make_book()
        self.rate = Rate("ETH",Decimal("2500"),NOW,"test fixture")

    def make_book(self):
        return GenesisOrderBook(self.path,recipients={"ETH":WALLET},terms_sha256=TERMS,
                                load_delivery=lambda:self.zip,ready=lambda:self.ready)

    def issue(self,buyer=BUYER,terms=TERMS):
        return self.orderbook.issue("ETH",buyer_id=buyer,accepted_terms_sha256=terms,
                                    rate=self.rate,now=NOW)

    def confirm(self,q,tx=TX):
        return self.orderbook.confirm(q["order_id"],q["access"],txid=tx,
                                      server_first_seen_at=int(NOW.timestamp()),rpc=None,now=NOW)

    def test_fixed_price_and_download_only_after_payment(self):
        q=self.issue()
        self.assertEqual(q["reference_usd"],"100.00")
        self.assertEqual(q["amount"],"0.040000000000000000")
        self.assertEqual(q["network_label"],"Ethereum mainnet")
        with self.assertRaises(PermissionError):
            self.orderbook.deliver(q["order_id"],q["access"])
        with patch("direct_genesis.verify",return_value="eth:mainnet:"+TX) as m:
            self.assertEqual(self.confirm(q)["kind"],"primary_sale")
            self.assertEqual(self.confirm(q)["kind"],"primary_sale")
            self.assertEqual(m.call_count,1)
            with self.assertRaises(NotAvailable):
                self.confirm(q,"0x"+"c"*64)
        self.orderbook=self.make_book()
        self.assertEqual(self.orderbook.deliver(q["order_id"],q["access"]),self.zip)
        with self.assertRaises(PermissionError):
            self.orderbook.deliver(q["order_id"],"wrong")
        with self.assertRaisesRegex(NotAvailable,"sold"):
            self.issue()

    def test_bad_terms_gates_and_package_cannot_issue(self):
        with self.assertRaisesRegex(NotAvailable,"terms"):
            self.issue(terms="wrong")
        self.ready=False
        with self.assertRaisesRegex(NotAvailable,"release"):
            self.issue()
        self.ready=True;self.zip=b"invalid"
        with self.assertRaisesRegex(NotAvailable,"package"):
            self.issue()

    def test_invalid_receipt_or_package_change_does_not_release(self):
        q=self.issue()
        with patch("direct_genesis.verify",side_effect=Unverified("wrong amount")), self.assertRaises(Unverified):
            self.confirm(q)
        self.zip=package("different fixture")
        with patch("direct_genesis.verify",return_value="eth:mainnet:"+TX), self.assertRaises(NotAvailable):
            self.confirm(q)
        with self.assertRaises(PermissionError):
            self.orderbook.deliver(q["order_id"],q["access"])

    def test_concurrent_buyers_reserve_exactly_once(self):
        def attempt(n):
            try:
                self.issue(buyer=f"another_buyer_0000_{n}")
                return True
            except NotAvailable:
                return False
        with ThreadPoolExecutor(max_workers=6) as pool:
            self.assertEqual(sum(pool.map(attempt,range(8))),1)

    def test_expired_reservation_stays_locked_until_reconciliation_exists(self):
        """Safety invariant, not proof that the commerce recovery gap is closed."""
        from datetime import timedelta
        original=self.issue()
        later=NOW+timedelta(days=1)
        with self.assertRaisesRegex(NotAvailable,"reserved"):
            self.orderbook.issue("ETH",buyer_id="next_buyer_01234567",accepted_terms_sha256=TERMS,
                rate=Rate("ETH",Decimal("2500"),later,"fixture"),now=later)
        with patch("direct_genesis.inspect_chain",return_value="eth:mainnet:"+TX):
            with self.assertRaisesRegex(NotAvailable,"closed before"):
                self.orderbook.observe(original["order_id"],original["access"],txid=TX,rpc=None,
                                        clock=lambda:later)
        with self.assertRaises(PermissionError):
            self.orderbook.paid_receipt(original["order_id"],original["access"])
