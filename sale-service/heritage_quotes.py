"""Read-only native-asset reference pricing. This module never converts funds."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_CEILING, localcontext
import json
from urllib.request import Request, urlopen

ASSETS = {
    "SOL": ("solana", "solana-local", 9),
    "BTC": ("bitcoin", "bitcoin-regtest", 8),
    "ETH": ("ethereum", "ethereum-local", 18),
}
QUOTE_TTL = timedelta(minutes=5)
MAX_RATE_AGE = timedelta(seconds=90)


def now_utc():
    return datetime.now(timezone.utc)


@dataclass(frozen=True)
class Rate:
    asset: str
    usd: Decimal
    observed_at: datetime
    source: str


def exchange_rate(asset: str) -> Rate:
    """Get the timestamped Coinbase Exchange trade price for a known USD product."""
    if asset not in ASSETS:
        raise ValueError("unsupported payment currency")
    uri = f"https://api.exchange.coinbase.com/products/{asset}-USD/ticker"
    req = Request(uri, headers={"Accept": "application/json",
                                "User-Agent": "Heritage-Reference-Quote/1.0"})
    with urlopen(req, timeout=6) as response:
        data = json.loads(response.read(65_536))
    return Rate(asset, Decimal(str(data["price"])),
                datetime.fromisoformat(data["time"].replace("Z", "+00:00")),
                "Coinbase Exchange " + asset + "-USD")


def fixed_quote(usd_cents: int, asset: str, rate: Rate, *, now: datetime) -> dict:
    if asset not in ASSETS or rate.asset != asset:
        raise ValueError("rate does not match the requested asset")
    if not isinstance(usd_cents, int) or not 0 < usd_cents <= 100_000_000:
        raise ValueError("invalid USD amount")
    if (not rate.usd.is_finite() or not Decimal("0.000001") <= rate.usd <= Decimal("1e9")
            or rate.observed_at.tzinfo is None or now.tzinfo is None
            or not -timedelta(seconds=5) <= now - rate.observed_at <= MAX_RATE_AGE):
        raise ValueError("reference price is unavailable, stale, or invalid")
    _, test_network, decimals = ASSETS[asset]
    with localcontext() as ctx:
        ctx.prec = 72
        amount_minor = (Decimal(usd_cents) * 10 ** decimals
                        / (Decimal(100) * rate.usd)).to_integral_value(rounding=ROUND_CEILING)
        amount = format(amount_minor.scaleb(-decimals), "f")
    return {
        "asset": asset, "network_label": test_network,
        "reference_usd": f"{usd_cents // 100}.{usd_cents % 100:02}",
        "rate_usd": format(rate.usd, "f"), "source": rate.source,
        "rate_time_utc": rate.observed_at.isoformat(),
        "expires_at_utc": (now + QUOTE_TTL).isoformat(),
        "amount_minor": str(int(amount_minor)), "amount": amount,
        "decimals": decimals,
    }
