"""Regression tests for explicit and mutually exclusive Genesis sale readiness."""
from types import SimpleNamespace
from unittest import TestCase, mock

import server


class SaleModeReadinessTest(TestCase):
    def test_auction_mode_never_invokes_direct_checkout_or_artifact_fetch(self):
        with mock.patch.object(server, "direct_delivery_probe") as probe, \
                mock.patch.object(server, "load_direct_runtime") as load:
            report, runtime = server.direct_mode_readiness(auction_enabled=True)
        self.assertIsNone(runtime)
        self.assertFalse(report["orders_enabled"])
        self.assertFalse(report["payment_enabled"])
        self.assertEqual(["auction_mode_active"], report["blockers"])
        self.assertEqual("not_evaluated", report["delivery_probe"])
        probe.assert_not_called()
        load.assert_not_called()

    def test_parked_auction_preserves_direct_runtime_blockers(self):
        with mock.patch.object(server, "direct_delivery_probe", return_value={"delivery_probe": "verified"}), \
                mock.patch.object(server, "load_direct_runtime", return_value=(None, ["orders_switch_off"])):
            report, runtime = server.direct_mode_readiness(auction_enabled=False)
        self.assertIsNone(runtime)
        self.assertFalse(report["orders_enabled"])
        self.assertFalse(report["payment_enabled"])
        self.assertEqual(["orders_switch_off"], report["blockers"])

    def test_verified_runtime_exposes_live_terms_only_after_authorization(self):
        runtime = SimpleNamespace(terms_hash="test-only")
        with mock.patch.object(server, "direct_delivery_probe", return_value={"delivery_probe": "verified"}), \
                mock.patch.object(server, "load_direct_runtime", return_value=(runtime, [])):
            report, result = server.direct_mode_readiness(auction_enabled=False)
        self.assertIs(runtime, result)
        self.assertTrue(report["orders_enabled"])
        self.assertTrue(report["payment_enabled"])
        self.assertEqual("test-only", report["terms_sha256"])

    def test_parked_startup_initializes_explicit_direct_readiness(self):
        with mock.patch.dict(server.os.environ, {"SALES_ENABLED": "0"}), \
                mock.patch.object(server, "DB_PATH", mock.MagicMock()), \
                mock.patch.object(server, "connect"), mock.patch.object(server, "init_auction"), \
                mock.patch.object(server, "parked_readiness", return_value={"auction_ready": False}), \
                mock.patch.object(server, "direct_mode_readiness", return_value=({"blockers": ["orders_switch_off"]}, None)) as direct:
            server.validate_startup()
            direct.assert_called_once_with(auction_enabled=False)
            self.assertEqual(["orders_switch_off"], server.DIRECT_READINESS["blockers"])

    def test_active_auction_startup_reports_direct_mode_block(self):
        with mock.patch.dict(server.os.environ, {"SALES_ENABLED": "1"}), \
                mock.patch.multiple(server, MERCHANT_WALLET="verified", DELIVERY_SECRET="x"*32,
                    DELIVERY_ENCRYPTED_PACKAGE=mock.MagicMock(), ARTWORK_SIGNING_KEY_B64="test",
                    PRODUCT=SimpleNamespace(terms_sha256="1"*64, terms_version="verified"),
                    ALLOWED_ORIGIN="https://example.org", AUCTION=object(),
                    SELLER_LEGAL_NAME="Test", SELLER_TRADE_NAME="Test", SELLER_COUNTRY="Test",
                    SELLER_ADDRESS="Test", SELLER_SUPPORT_EMAIL="test@example.org",
                    DB_PATH=mock.MagicMock()), \
                mock.patch.object(server, "validate_pubkey"), \
                mock.patch.object(server, "verify_seller_terms_signature"), \
                mock.patch.object(server, "load_configured_delivery", return_value=b"test"), \
                mock.patch.object(server, "readiness_snapshot", return_value={"auction_ready": True}), \
                mock.patch.object(server, "connect"), mock.patch.object(server, "init_auction"), \
                mock.patch.object(server, "direct_delivery_probe") as probe, \
                mock.patch.object(server, "load_direct_runtime") as load:
            server.validate_startup()
            self.assertEqual(["auction_mode_active"], server.DIRECT_READINESS["blockers"])
            self.assertFalse(server.DIRECT_READINESS["orders_enabled"])
            self.assertFalse(server.DIRECT_READINESS["payment_enabled"])
            self.assertIsNone(server.DIRECT_RUNTIME)
            probe.assert_not_called()
            load.assert_not_called()
