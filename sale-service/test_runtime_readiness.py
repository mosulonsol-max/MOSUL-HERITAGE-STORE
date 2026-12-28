import unittest
from readiness import runtime_readiness

class RuntimeReadinessTest(unittest.TestCase):
    def test_no_enable_from_assets(self):
        report={"auction_ready":True,"blockers":[]}
        self.assertFalse(runtime_readiness(report,sales_enabled=False,auction_configured=True)["payment_enabled"])
    def test_no_enable_if_blocked(self):
        self.assertFalse(runtime_readiness({"auction_ready":True,"blockers":["seller_terms_signature"]},sales_enabled=True,auction_configured=True)["payment_enabled"])
    def test_live_adapter_reported(self):
        report={"auction_ready":True,"blockers":[],"payment_enabled":False}
        self.assertTrue(runtime_readiness(report,sales_enabled=True,auction_configured=True)["payment_enabled"])
        self.assertFalse(report["payment_enabled"])
