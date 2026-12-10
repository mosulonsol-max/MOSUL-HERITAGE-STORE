"""Staging contract only: do not import from either production server."""
from dataclasses import dataclass
import re
from native_payment_receipts import PaymentIntent, Unverified, verify

NATIVE_NETWORKS = {"SOL": "solana-mainnet", "BTC": "bitcoin-mainnet", "ETH": "ethereum-mainnet"}


@dataclass(frozen=True)
class BoundOrder:
    """Created server-side after acceptance; never built from a provider event."""
    order_id: str
    payout_intent: PaymentIntent


def independently_verify(order, event, *, server_first_seen_at, rpc):
    """Check a retrieved, authenticated provider event against local order and chain state.

    The caller still needs durable/event authentication and atomic receipt use.
    A verified payout reference here is not an instruction to release inventory.
    """
    if not isinstance(order, BoundOrder) or not isinstance(event, dict):
        raise Unverified("invalid settlement data")
    p = order.payout_intent
    p.validate()
    if (not re.fullmatch(r"[a-zA-Z0-9_-]{24}", order.order_id)
            or event.get("environment") != "production"
            or event.get("event") != "wallet-payout-finalized"
            or event.get("order_id") != order.order_id
            or event.get("asset") != p.currency
            or event.get("network") != NATIVE_NETWORKS[p.currency]
            or event.get("recipient") != p.recipient
            or event.get("net_minor") != str(p.amount_minor)
            or event.get("invoice_marker") != p.invoice_marker
            or not isinstance(event.get("txid"), str)):
        raise Unverified("settlement does not match the approved order")
    return verify(p, event["txid"], server_first_seen_at, rpc)
