#!/usr/bin/env python3
"""HTTP adapter for the fail-closed Mainnet sale service."""
from __future__ import annotations

import hmac
import datetime as dt
import json
import mimetypes
import os
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

sys.path.insert(0, str(Path(__file__).resolve().parent))
from core import (MainnetRpc, authorize_download, comparable_sales, confirm_order,
                  connect, create_order, load_product, renew_pending_order_claim,
                  validate_pubkey,
                  verify_seller_terms_signature)
from auction import (AuctionConfig, auction_snapshot, consume_winner_order_challenge,
                    create_bid_challenge, create_winner_order_challenge,
                    init_auction, payable_winner, submit_bid, usd_raw, usd_text)
from readiness import evaluate_readiness, runtime_readiness
from pricing import mosul_usd_quote
from delivery import load_private_package
from direct_delivery_candidate import probe as direct_delivery_probe
from direct_routes import handle as direct_route, load_runtime as load_direct_runtime, ORIGIN as DIRECT_ORIGIN
from install_delivery_artifact import install_artifact

ROOT = Path(__file__).resolve().parent
DB_PATH = Path(os.environ.get("SALE_DB", "data/sales.sqlite3"))
PRODUCT_PATH = Path(os.environ.get(
    "SALE_PRODUCT", str(ROOT / "products" / "MOSUL-GENESIS-000001.json")))
ASSET_MANIFEST_PATH = Path(os.environ.get(
    "SALE_ASSET_MANIFEST",
    str(ROOT / "products" / "MOSUL-GENESIS-000001.assets.json")))
DELIVERY_SECRET = os.environ.get("DELIVERY_TOKEN_SECRET", "")
DELIVERY_ENCRYPTED_PACKAGE = Path(os.environ.get("DELIVERY_ENCRYPTED_PACKAGE_PATH", ""))
ARTWORK_SIGNING_KEY_B64 = os.environ.get("ARTWORK_SIGNING_KEY_B64", "")
DELIVERY_PACKAGE_BYTES = b""
PARKED_READINESS = None
DIRECT_READINESS = None
DIRECT_RUNTIME = None
RPC_URL = os.environ.get("SOLANA_MAINNET_RPC", "https://api.mainnet-beta.solana.com")
ALLOWED_ORIGIN = os.environ.get("SALE_ALLOWED_ORIGIN", "")
ADMIN_TOKEN = os.environ.get("SALE_ADMIN_TOKEN", "")
SELLER_LEGAL_NAME = os.environ.get("SELLER_LEGAL_NAME", "")
SELLER_TRADE_NAME = os.environ.get("SELLER_TRADE_NAME", "MOSUL HERITAGE STORE")
SELLER_COUNTRY = os.environ.get("SELLER_COUNTRY", "")
SELLER_ADDRESS = os.environ.get("SELLER_ADDRESS", "")
SELLER_SUPPORT_EMAIL = os.environ.get("SELLER_SUPPORT_EMAIL", "")
SELLER_TERMS_SIGNED_AT = os.environ.get("SELLER_TERMS_SIGNED_AT", "")
SELLER_TERMS_SIGNATURE_B64 = os.environ.get("SELLER_TERMS_SIGNATURE_B64", "")
SALES_ENABLED = os.environ.get("SALES_ENABLED", "0") == "1"
PRODUCT = load_product(PRODUCT_PATH)
MERCHANT_WALLET = os.environ.get("SALES_MERCHANT_WALLET", PRODUCT.merchant_wallet)


def load_auction_config() -> AuctionConfig | None:
    names = ("SALE_AUCTION_ID", "SALE_AUCTION_STARTS_AT", "SALE_AUCTION_ENDS_AT")
    if not all(os.environ.get(name) for name in names):
        return None
    try:
        starts = dt.datetime.fromisoformat(os.environ[names[1]].replace("Z", "+00:00"))
        ends = dt.datetime.fromisoformat(os.environ[names[2]].replace("Z", "+00:00"))
        opening = PRODUCT.auction_opening_bid_usd
        increment = PRODUCT.auction_increment_usd
        if usd_raw(os.environ.get("SALE_AUCTION_OPENING_BID_USD", opening)) != usd_raw(opening):
            raise ValueError("opening bid differs from the signed product terms")
        if usd_raw(os.environ.get("SALE_AUCTION_INCREMENT_USD", increment)) != usd_raw(increment):
            raise ValueError("bid increment differs from the signed product terms")
        return AuctionConfig(os.environ[names[0]], starts, ends,
                             usd_raw(opening), usd_raw(increment))
    except (ValueError, TypeError) as exc:
        raise SystemExit(f"invalid auction configuration: {exc}") from None


AUCTION = load_auction_config()


def seller_signature_valid() -> bool:
    try:
        verify_seller_terms_signature(
            legal_name=SELLER_LEGAL_NAME, trade_name=SELLER_TRADE_NAME,
            wallet=MERCHANT_WALLET, product=PRODUCT,
            signed_at=SELLER_TERMS_SIGNED_AT,
            signature_b64=SELLER_TERMS_SIGNATURE_B64,
        )
        return True
    except (ValueError, PermissionError):
        return False


def readiness_snapshot(*, package_probe: bytes | None = None) -> dict:
    return evaluate_readiness(
        product_path=PRODUCT_PATH,
        asset_manifest_path=ASSET_MANIFEST_PATH,
        delivery_package_bytes=(DELIVERY_PACKAGE_BYTES if package_probe is None else package_probe) or None,
        seller_signature_valid=seller_signature_valid(),
        auction_configured=AUCTION is not None,
        seller_disclosure_complete=all((
            SELLER_LEGAL_NAME, SELLER_TRADE_NAME, SELLER_COUNTRY,
            SELLER_ADDRESS, SELLER_SUPPORT_EMAIL,
        )),
    )


class Handler(BaseHTTPRequestHandler):
    server_version = "MosulSaleService/1.0"

    def log_message(self, _format: str, *args) -> None:
        # Requests may contain short-lived download tokens in their query string.
        # The reverse proxy must also redact those query strings from access logs.
        return

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        origin = DIRECT_ORIGIN if self.path.startswith("/direct/") else ALLOWED_ORIGIN
        if origin:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        super().end_headers()

    def _json(self, status: int, value: dict) -> None:
        body = json.dumps(value, separators=(",", ":")).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _body(self) -> dict:
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0 or length > 16384:
            raise ValueError("invalid request size")
        value = json.loads(self.rfile.read(length))
        if not isinstance(value, dict):
            raise ValueError("JSON object required")
        return value

    def _same_origin(self) -> bool:
        return bool(ALLOWED_ORIGIN) and self.headers.get("Origin") == ALLOWED_ORIGIN

    def _admin(self) -> bool:
        return bool(ADMIN_TOKEN) and hmac.compare_digest(
            self.headers.get("Authorization", ""), "Bearer " + ADMIN_TOKEN)

    def do_OPTIONS(self) -> None:
        if self.path.startswith("/direct/"):
            if self.headers.get("Origin") != DIRECT_ORIGIN:
                return self._json(403, {"error":"origin not allowed"})
            self.send_response(204)
            self.send_header("Access-Control-Allow-Methods","GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers","Content-Type, Authorization")
            self.end_headers()
            return
        if not self._same_origin():
            return self._json(403, {"error": "origin not allowed"})
        self.send_response(204)
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path == "/health":
            return self._json(200, {"status": "ready" if SALES_ENABLED else "sales_disabled",
                                    "sales_enabled": SALES_ENABLED,
                                    "network": "mainnet-beta",
                                    "product_id": PRODUCT.id,
                                    "seller": ({"trade_name": SELLER_TRADE_NAME,
                                               "name": SELLER_LEGAL_NAME,
                                               "country": SELLER_COUNTRY,
                                                                                              "support_email": SELLER_SUPPORT_EMAIL}
                                               if SALES_ENABLED else None)})
        if parsed.path.startswith("/direct/"):
            return direct_route(self,"GET",parsed.path,DIRECT_RUNTIME,
                DIRECT_READINESS or {"orders_enabled":False,"payment_enabled":False,"delivery_probe":"not_evaluated","blockers":["direct_readiness_not_initialized"]})
        if parsed.path == "/readiness":
            report = PARKED_READINESS if not SALES_ENABLED and PARKED_READINESS is not None else readiness_snapshot()
            return self._json(200, runtime_readiness(report, sales_enabled=SALES_ENABLED, auction_configured=AUCTION is not None))
        if not SALES_ENABLED:
            return self._json(503, {"error": "sales are not enabled"})
        if parsed.path == "/auction" and AUCTION:
            with connect(DB_PATH) as db:
                return self._json(200, auction_snapshot(db, AUCTION, product_id=PRODUCT.id))
        if parsed.path == "/comparables" and self._admin():
            with connect(DB_PATH) as db:
                return self._json(200, comparable_sales(db))
        parts = parsed.path.strip("/").split("/")
        if len(parts) == 3 and parts[0] == "orders" and parts[2] == "download":
            token = parse_qs(parsed.query).get("token", [""])[0]
            try:
                with connect(DB_PATH) as db:
                    authorize_download(db, parts[1], token, DELIVERY_SECRET)
                package_bytes = DELIVERY_PACKAGE_BYTES
                size = len(package_bytes)
                self.send_response(200)
                self.send_header("Content-Type", mimetypes.guess_type(DELIVERY_PACKAGE.name)[0]
                                 or "application/octet-stream")
                self.send_header("Content-Disposition",
                                 'attachment; filename="MOSUL-GENESIS-000001.zip"')
                self.send_header("Content-Length", str(size))
                self.end_headers()
                for offset in range(0, size, 1024 * 1024):
                    self.wfile.write(package_bytes[offset:offset + 1024 * 1024])
                return
            except (PermissionError, OSError):
                return self._json(403, {"error": "download unavailable"})
        self._json(404, {"error": "not found"})

    def do_POST(self) -> None:
        if self.path.startswith("/direct/"):
            return direct_route(self,"POST",urlparse(self.path).path,DIRECT_RUNTIME,DIRECT_READINESS or {})
        if not SALES_ENABLED:
            return self._json(503, {"error": "sales are not enabled"})
        if not self._same_origin():
            return self._json(403, {"error": "origin not allowed"})
        try:
            body = self._body()
            with connect(DB_PATH) as db:
                if self.path == "/bids/challenge" and AUCTION:
                    accepted = str(body["accepted_terms_sha256"])
                    if not hmac.compare_digest(accepted, PRODUCT.terms_sha256):
                        raise PermissionError("accept the current auction terms first")
                    bidder = str(body["bidder_wallet"])
                    if hmac.compare_digest(bidder, MERCHANT_WALLET):
                        raise PermissionError("the seller cannot bid on this auction")
                    result = create_bid_challenge(
                        db, AUCTION, bidder, str(body["amount_usd"]),
                        accepted,
                    )
                elif self.path == "/bids" and AUCTION:
                    result = submit_bid(db, AUCTION, str(body["challenge_id"]),
                                        str(body["signature_base64"]))
                elif self.path == "/orders/challenge" and AUCTION:
                    accepted = str(body["accepted_terms_sha256"])
                    if not hmac.compare_digest(accepted, PRODUCT.terms_sha256):
                        raise PermissionError("accept the current auction terms first")
                    result = create_winner_order_challenge(
                        db, AUCTION, PRODUCT.id, MERCHANT_WALLET,
                        str(body["idempotency_key"]), accepted,
                        str(body["buyer_wallet"]),
                    )
                elif self.path == "/orders" and AUCTION:
                    accepted = str(body["accepted_terms_sha256"])
                    if not hmac.compare_digest(accepted, PRODUCT.terms_sha256):
                        raise PermissionError("accept the current auction terms first")
                    winner, active_order = payable_winner(db, AUCTION, PRODUCT.id)
                    if not winner:
                        raise ValueError("auction ended without a valid bid")
                    buyer_wallet = str(body.get("buyer_wallet", ""))
                    if not hmac.compare_digest(buyer_wallet, winner["bidder_wallet"]):
                        raise PermissionError("only the highest bidder can pay this order")
                    consume_winner_order_challenge(
                        db, AUCTION, str(body["challenge_id"]),
                        str(body["signature_base64"]), winner=winner,
                        merchant_wallet=MERCHANT_WALLET,
                        idempotency_key=str(body["idempotency_key"]),
                        terms_sha256=accepted,
                    )
                    if active_order:
                        result = renew_pending_order_claim(
                            db, order_id=active_order["id"], buyer_wallet=buyer_wallet,
                            auction_bid_id=winner["id"], merchant_wallet=MERCHANT_WALLET,
                            product=PRODUCT,
                        )
                    else:
                        quote = mosul_usd_quote() if PRODUCT.payment_asset == "MOSUL" else None
                        result = create_order(
                            db, product=PRODUCT, merchant_wallet=MERCHANT_WALLET,
                            idempotency_key=str(body["idempotency_key"]),
                            buyer_wallet=buyer_wallet, accepted_terms_sha256=accepted,
                            ttl_minutes=1440, price_usd=usd_text(winner["amount_raw"]),
                            auction_bid_id=winner["id"],
                            token_price_usd=quote["price_usd"] if quote else None,
                            token_quote_at=quote["quoted_at"] if quote else None,
                            quote_source=quote["source"] if quote else None,
                            quote_liquidity_usd=quote["liquidity_usd"] if quote else None,
                            quote_pair_address=quote["pair_address"] if quote else None,
                        )
                        with db:
                            db.execute("UPDATE auction_bids SET status='selected' WHERE id=? AND status='valid'",
                                       (winner["id"],))
                elif self.path == "/orders" and not AUCTION:
                    return self._json(503, {"error": "auction configuration is unavailable"})
                elif self.path.startswith("/orders/") and self.path.endswith("/confirm"):
                    order_id = self.path.split("/")[2]
                    result = confirm_order(
                        db, order_id=order_id, signature=str(body["signature"]),
                        claim_secret=str(body["claim_secret"]),
                        product=PRODUCT, rpc=MainnetRpc(RPC_URL),
                        delivery_secret=DELIVERY_SECRET,
                    )
                    result["download_url"] = (
                        f"/orders/{order_id}/download?token={result['download_token']}")
                else:
                    return self._json(404, {"error": "not found"})
            self._json(200, result)
        except (KeyError, ValueError, PermissionError) as exc:
            self._json(400, {"error": str(exc)})
        except Exception:
            self._json(503, {"error": "service unavailable"})


def load_configured_delivery() -> bytes:
    assets = json.loads(ASSET_MANIFEST_PATH.read_text(encoding="utf-8"))
    package = assets["delivery_package"]
    return load_private_package(
        DELIVERY_ENCRYPTED_PACKAGE,
        signing_seed_b64=ARTWORK_SIGNING_KEY_B64,
        expected_encrypted_sha256=package["encrypted_artifact_sha256"],
        expected_package_sha256=package["sha256"],
        product_id=PRODUCT.id,
    )


def parked_readiness() -> dict:
    if not ARTWORK_SIGNING_KEY_B64:
        return {**readiness_snapshot(package_probe=b""), "delivery_probe": "not_configured"}
    try:
        if not DELIVERY_ENCRYPTED_PACKAGE.is_file():
            # The original deploy hook only runs once. Restore ciphertext on the
            # ordinary parked service only to the known persistent-disk location.
            # Never overwrite a file, and never accept an arbitrary path or URL.
            standard = Path("/app/data/private/MOSUL-GENESIS-000001-package.zip.aes")
            if DELIVERY_ENCRYPTED_PACKAGE != standard:
                return {**readiness_snapshot(package_probe=b""), "delivery_probe": "not_configured"}
            install_artifact(destination=standard, manifest_path=ASSET_MANIFEST_PATH, timeout=12, overwrite=False)
        # Cache only the readiness result. Never retain/deploy decrypted bytes in parked mode.
        report = readiness_snapshot(package_probe=load_configured_delivery())
    except (OSError, ValueError, TypeError, KeyError, RuntimeError):
        return {**readiness_snapshot(package_probe=b""), "delivery_probe": "failed"}
    return {**report, "delivery_probe": "verified" if any(
        gate["name"] == "delivery_package" and gate["passed"] for gate in report["gates"]
    ) else "failed"}


def direct_mode_readiness(*, auction_enabled: bool) -> tuple[dict, object | None]:
    """Report direct-sale readiness without exposing the same 1/1 asset twice.

    Auction and direct orders currently have separate databases. Never open
    direct checkout while the auction mode is active. A future concurrent
    mode requires a shared, transactional inventory and reconciliation.
    """
    if auction_enabled:
        return {"product_id": "MOSUL-GENESIS-000001", "price_usd": "100.00",
                "delivery_probe": "not_evaluated", "orders_enabled": False,
                "payment_enabled": False, "blockers": ["auction_mode_active"]}, None
    report = direct_delivery_probe(
        products=ROOT / "products", key=ARTWORK_SIGNING_KEY_B64,
        url=os.environ.get("DIRECT_GENESIS_ARTIFACT_URL"))
    runtime, blockers = load_direct_runtime(
        os.environ, ROOT / "products", DB_PATH.parent / "genesis-direct.sqlite3", report)
    report.update(orders_enabled=runtime is not None,
                  payment_enabled=runtime is not None, blockers=blockers)
    if runtime is not None:
        report["terms_sha256"] = runtime.terms_hash
    return report, runtime


def validate_startup() -> None:
    global DELIVERY_PACKAGE_BYTES, PARKED_READINESS, DIRECT_READINESS, DIRECT_RUNTIME
    PARKED_READINESS = None
    DIRECT_READINESS = None
    DIRECT_RUNTIME = None
    enabled = os.environ.get("SALES_ENABLED", "0")
    if enabled not in {"0", "1"}:
        raise SystemExit("SALES_ENABLED must be exactly 0 or 1")
    if enabled == "0":
        # Allow a health-checked, fail-closed deployment before the owner has
        # installed the private delivery ZIP and completed auction settings.
        DB_PATH.parent.mkdir(parents=True, exist_ok=True)
        with connect(DB_PATH) as db:
            init_auction(db)
        DELIVERY_PACKAGE_BYTES = b""
        PARKED_READINESS = parked_readiness()
        DIRECT_READINESS, DIRECT_RUNTIME = direct_mode_readiness(auction_enabled=False)
        return
    if not MERCHANT_WALLET or len(DELIVERY_SECRET) < 32:
        raise SystemExit("SALES_MERCHANT_WALLET and a strong DELIVERY_TOKEN_SECRET are required")
    try:
        validate_pubkey(MERCHANT_WALLET)
    except ValueError:
        raise SystemExit("SALES_MERCHANT_WALLET must be a valid Solana public key") from None
    if not DELIVERY_ENCRYPTED_PACKAGE.is_file():
        raise SystemExit("DELIVERY_ENCRYPTED_PACKAGE_PATH must point to the private encrypted product artifact")
    if not ARTWORK_SIGNING_KEY_B64:
        raise SystemExit("ARTWORK_SIGNING_KEY_B64 is required to decrypt the private delivery artifact")
    if PRODUCT.terms_sha256 == "0" * 64 or PRODUCT.terms_version == "owner-signature-required":
        raise SystemExit("replace the draft buyer terms with the signed version and its SHA-256")
    try:
        verify_seller_terms_signature(
            legal_name=SELLER_LEGAL_NAME, trade_name=SELLER_TRADE_NAME,
            wallet=MERCHANT_WALLET, product=PRODUCT,
            signed_at=SELLER_TERMS_SIGNED_AT,
            signature_b64=SELLER_TERMS_SIGNATURE_B64,
        )
    except (ValueError, PermissionError) as exc:
        raise SystemExit(f"valid seller wallet signature over the exact terms is required: {exc}") from None
    try:
        DELIVERY_PACKAGE_BYTES = load_configured_delivery()
    except (OSError, ValueError, TypeError, KeyError):
        raise SystemExit("private delivery artifact verification failed") from None
    readiness = readiness_snapshot()
    if not readiness["auction_ready"]:
        raise SystemExit("auction readiness gates failed: " + ", ".join(readiness["blockers"]))
    if not ALLOWED_ORIGIN.startswith("https://"):
        raise SystemExit("SALE_ALLOWED_ORIGIN must be the HTTPS storefront origin")
    if not AUCTION:
        raise SystemExit("complete the auction id, dates, opening bid, and increment")
    if not SELLER_LEGAL_NAME or not SELLER_TRADE_NAME or not SELLER_COUNTRY or not SELLER_ADDRESS or not SELLER_SUPPORT_EMAIL:
        raise SystemExit("seller name, country, address, and support email are required for buyer disclosure")
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    with connect(DB_PATH) as db:
        init_auction(db)
    DIRECT_READINESS, DIRECT_RUNTIME = direct_mode_readiness(auction_enabled=True)


def main() -> int:
    validate_startup()
    host = os.environ.get("SALE_BIND", "127.0.0.1")
    port = int(os.environ.get("PORT", "8080"))
    ThreadingHTTPServer((host, port), Handler).serve_forever()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
