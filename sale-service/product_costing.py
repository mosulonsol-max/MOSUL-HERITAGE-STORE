"""Private per-piece cost calculation; never publishes or activates a listing."""
from __future__ import annotations
import argparse
from fractions import Fraction
import json
from pathlib import Path
import re

CATEGORIES = (
    "concept_and_design", "generation_and_compute", "editing_and_quality",
    "rights_and_research", "packaging_and_delivery", "allocated_overhead",
)
PRICE_MULTIPLIER = 3
MIN_PRICING_COST_USD_CENTS = 3000
APPROVED_GENESIS = "MOSUL-GENESIS-000001"
EXISTING_GENESIS_USD_CENTS = 10000
ASSET_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,79}", re.ASCII)
DECIMAL = re.compile(r"(?:0|[1-9][0-9]{0,8})(?:\.[0-9]{1,8})?", re.ASCII)


def decimal(value):
    if not isinstance(value, str) or not DECIMAL.fullmatch(value):
        raise ValueError("use a nonnegative decimal string, not a float")
    return Fraction(value)


def cents(value):
    """Round the full summed cost to cents once, half up."""
    scaled = value * 100
    return (2 * scaled.numerator + scaled.denominator) // (2 * scaled.denominator)


def input_id(value):
    if not isinstance(value, str) or not ASSET_ID.fullmatch(value):
        raise ValueError("invalid asset or cost line identifier")
    return value


def amount(line):
    basis = line.get("basis")
    if basis == "documented_zero":
        return Fraction(0)
    if basis == "actual_usd":
        result = decimal(line["usd"])
    elif basis == "units_x_rate":
        result = decimal(line["units"]) * decimal(line["usd_per_unit"])
    elif basis == "shared_pool":
        pool = decimal(line["pool_total_usd"])
        share = decimal(line["assigned_units"])
        total = decimal(line["total_units"])
        if not 0 < share <= total:
            raise ValueError("allocation must use a positive assigned share of the full pool")
        result = pool * share / total
    else:
        raise ValueError("unknown or missing cost basis")
    if result <= 0:
        raise ValueError("zero expense requires documented_zero and an evidence reference")
    return result


def calculate(record):
    """Return a private calculation based only on documented, operator-reviewed inputs."""
    asset_id = input_id(record.get("asset_id"))
    buckets = record.get("costs")
    if not isinstance(buckets, dict) or set(buckets) - set(CATEGORIES):
        raise ValueError("costs must be a mapping of known cost categories")
    missing, evidence_ids, pool_ids = [], set(), set()
    total = Fraction(0)
    for category in CATEGORIES:
        items = buckets.get(category)
        if items is None or items == []:
            missing.append(category)
            continue
        if not isinstance(items, list) or len(items) > 300:
            raise ValueError("cost category must contain a bounded list")
        for line in items:
            if not isinstance(line, dict):
                raise ValueError("invalid cost line")
            reference = line.get("evidence")
            if line.get("reviewed") is not True or not isinstance(reference, str) or not reference.strip():
                if category not in missing:
                    missing.append(category)
                continue
            line_id = input_id(line.get("id"))
            if line_id in evidence_ids:
                raise ValueError("duplicate cost line")
            evidence_ids.add(line_id)
            if line.get("basis") == "shared_pool":
                pool_id = input_id(line.get("pool_id"))
                if pool_id in pool_ids:
                    raise ValueError("shared pool counted twice on the same piece")
                pool_ids.add(pool_id)
            total += amount(line)
    established = EXISTING_GENESIS_USD_CENTS if asset_id == APPROVED_GENESIS else None
    cost = None if missing else cents(total)
    pricing_cost = None if cost is None else max(cost, MIN_PRICING_COST_USD_CENTS)
    proposed = None if pricing_cost is None else PRICE_MULTIPLIER * pricing_cost
    return {
        "asset_id": asset_id,
        "currency": "USD",
        "status": "incomplete" if missing else "costed",
        "missing_categories": missing,
        "cost_usd_cents": cost,
        "pricing_cost_usd_cents": pricing_cost,
        "minimum_sale_price_usd_cents": PRICE_MULTIPLIER * MIN_PRICING_COST_USD_CENTS,
        "pricing_floor_applied": cost is not None and cost < MIN_PRICING_COST_USD_CENTS,
        "formula_price_usd_cents": proposed,
        "existing_approved_price_usd_cents": established,
        "price_review_needed": established is not None and proposed is not None and established != proposed,
        "publishes_price": False,
    }


def _no_duplicates(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate JSON key")
        result[key] = value
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("private_cost_record", type=Path)
    cli = parser.parse_args()
    data = json.loads(cli.private_cost_record.read_text(encoding="utf-8"), object_pairs_hook=_no_duplicates)
    print(json.dumps(calculate(data), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
