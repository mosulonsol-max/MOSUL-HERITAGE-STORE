import concurrent.futures
import datetime as dt
import sqlite3
import tempfile
import threading
import unittest
from pathlib import Path

from ownership import history, init_ownership, record_sale

ASSET = "MOSUL-GENESIS-000001"
WHEN = dt.datetime(2026, 12, 8, 15, tzinfo=dt.timezone.utc)


class OwnershipTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        init_ownership(self.db)

    def tearDown(self):
        self.db.close()

    def sale(self, **overrides):
        return record_sale(self.db, **({
            "asset_id": ASSET, "verified_payment_id": "private:payment-001",
            "new_owner_id": "private-collector-1", "amount_minor": 10**21,
            "currency": "ETH", "occurred_at": WHEN,
        } | overrides))

    def test_primary_then_resale_exposes_only_deliberately_public_fields(self):
        initial = self.sale(public_alias="Private name, not consented")
        resale = self.sale(verified_payment_id="private:second",
                           expected_owner_id="private-collector-1",
                           new_owner_id="private-collector-2",
                           occurred_at=WHEN + dt.timedelta(hours=2),
                           currency="BTC", amount_minor=45678,
                           public_alias="جامع التراث", public_consent=True)
        self.assertEqual(history(self.db, ASSET), [initial, resale])
        self.assertEqual(initial, {"sequence": 1, "kind": "primary_sale",
                                  "amount_minor": "1000000000000000000000", "currency": "ETH",
                                  "occurred_at": WHEN.isoformat(timespec="microseconds"),
                                  "public_alias": None})
        self.assertEqual(resale["kind"], "resale")
        self.assertEqual(resale["public_alias"], "جامع التراث")
        self.assertNotIn("private", repr(history(self.db, ASSET)))

    def test_new_sale_requires_correct_previous_owner_and_unique_payment(self):
        initial = self.sale()
        self.assertEqual(initial, self.sale())
        with self.assertRaisesRegex(ValueError, "already recorded"):
            self.sale(asset_id="unrelated-asset")
        for owner in (None, "other-collector"):
            with self.assertRaises(PermissionError):
                self.sale(expected_owner_id=owner, new_owner_id="someone-else",
                          verified_payment_id="private:second")
        self.assertEqual(history(self.db, ASSET), [initial])

    def test_alias_validations_and_ledger_are_fail_closed(self):
        for alias in ("<Buyer>", "x@example.com", "x\ny", "x\u202Ey"):
            with self.assertRaises(ValueError):
                self.sale(public_alias=alias, public_consent=True)
        self.sale()
        for statement in ("DELETE FROM ownership_events", "UPDATE ownership_events SET currency='BTC'"):
            with self.assertRaisesRegex(sqlite3.IntegrityError, "append-only"):
                self.db.execute(statement)

    def test_record_joins_settlement_transaction_and_can_be_rolled_back(self):
        self.db.execute("BEGIN")
        self.sale()
        self.assertEqual(len(history(self.db, ASSET)), 1)
        self.db.rollback()
        self.assertEqual(history(self.db, ASSET), [])

    def test_concurrent_resales_do_not_create_two_owners(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "registry.sqlite"
            with sqlite3.connect(path) as db:
                init_ownership(db)
                defaults = {"asset_id": ASSET, "occurred_at": WHEN,
                            "amount_minor": 123, "currency": "SOL"}
                record_sale(db, **defaults, verified_payment_id="receipt-one", new_owner_id="owner-1")
            barrier = threading.Barrier(2)

            def transfer(index):
                with sqlite3.connect(path) as db:
                    barrier.wait(5)
                    try:
                        record_sale(db, **defaults, verified_payment_id=f"resale-{index}",
                                    expected_owner_id="owner-1", new_owner_id=f"owner-{index}")
                        return "accepted"
                    except PermissionError:
                        return "denied"

            with concurrent.futures.ThreadPoolExecutor(2) as pool:
                self.assertCountEqual(pool.map(transfer, (2, 3)), ["accepted", "denied"])
            with sqlite3.connect(path) as db:
                self.assertEqual(len(history(db, ASSET)), 2)
