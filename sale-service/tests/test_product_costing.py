import unittest
from copy import deepcopy

from product_costing import CATEGORIES, calculate, APPROVED_GENESIS


def sheet():
    buckets={bucket:[{"id":bucket,"basis":"documented_zero","evidence":"Reviewed internal log","reviewed":True}]
             for bucket in CATEGORIES}
    buckets["concept_and_design"][0].update(basis="units_x_rate",units="2",usd_per_unit="12.50")
    buckets["generation_and_compute"][0].update(basis="actual_usd",usd="4.80")
    buckets["allocated_overhead"][0].update(basis="shared_pool",pool_id="month-a",
                                             pool_total_usd="42",assigned_units="1",total_units="6")
    return {"asset_id":"TEST-PIECE-1","costs":buckets}


class CostingTests(unittest.TestCase):
    def test_complete_cost_times_three(self):
        p=calculate(sheet())
        self.assertEqual(p["cost_usd_cents"],3680)
        self.assertEqual(p["formula_price_usd_cents"],11040)
        self.assertFalse(p["publishes_price"])
        self.assertFalse(p["pricing_floor_applied"])

    def test_missing_or_unreviewed_cost_never_issues_price(self):
        x=sheet();del x["costs"]["rights_and_research"]
        x["costs"]["packaging_and_delivery"][0]["reviewed"]=False
        r=calculate(x)
        self.assertEqual(set(r["missing_categories"]),{"rights_and_research","packaging_and_delivery"})
        self.assertIsNone(r["cost_usd_cents"]);self.assertIsNone(r["formula_price_usd_cents"])
        self.assertEqual(r["minimum_sale_price_usd_cents"],9000)

    def test_keep_approved_genesis_price_and_flag_difference(self):
        x=sheet();x["asset_id"]=APPROVED_GENESIS
        r=calculate(x)
        self.assertEqual(r["existing_approved_price_usd_cents"],10000)
        self.assertEqual(r["formula_price_usd_cents"],11040)
        self.assertTrue(r["price_review_needed"])

    def test_reject_pool_duplicate_and_invalid_allocation(self):
        x=sheet()
        y=deepcopy(x["costs"]["allocated_overhead"][0]);y["id"]="same-pool-again"
        x["costs"]["allocated_overhead"].append(y)
        with self.assertRaisesRegex(ValueError,"counted twice"):
            calculate(x)
        x=sheet();x["costs"]["allocated_overhead"][0]["assigned_units"]="7"
        with self.assertRaisesRegex(ValueError,"allocation"):
            calculate(x)

    def test_round_total_then_multiply(self):
        x=sheet()
        for lines in x["costs"].values(): lines[0]["basis"]="documented_zero"
        x["costs"]["generation_and_compute"][0].update(basis="actual_usd",usd="1.005")
        self.assertEqual(calculate(x)["cost_usd_cents"],101)
        self.assertEqual(calculate(x)["formula_price_usd_cents"],9000)

    def test_documented_zero_uses_floor_but_float_rejected(self):
        x=sheet()
        for lines in x["costs"].values(): lines[0]["basis"]="documented_zero"
        self.assertEqual(calculate(x)["cost_usd_cents"],0)
        self.assertEqual(calculate(x)["pricing_cost_usd_cents"],3000)
        self.assertEqual(calculate(x)["formula_price_usd_cents"],9000)
        x["costs"]["generation_and_compute"][0].update(basis="actual_usd",usd=1.1)
        with self.assertRaisesRegex(ValueError,"decimal string"):
            calculate(x)

    def test_cost_floor_does_not_change_measured_cost(self):
        x=sheet()
        for lines in x["costs"].values(): lines[0]["basis"]="documented_zero"
        x["costs"]["concept_and_design"][0].update(basis="actual_usd",usd="29.00")
        r=calculate(x)
        self.assertEqual(r["cost_usd_cents"],2900)
        self.assertEqual(r["formula_price_usd_cents"],9000)
        self.assertTrue(r["pricing_floor_applied"])
