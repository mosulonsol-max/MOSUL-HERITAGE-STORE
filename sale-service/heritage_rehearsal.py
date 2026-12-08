"""Loopback-only, simulated Heritage checkout. No chain SDK, key or real payment."""
from __future__ import annotations

from decimal import Decimal
from datetime import datetime
from hashlib import sha256
from hmac import compare_digest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
import json
from pathlib import Path
import secrets
import sqlite3
import sys
import threading
from zipfile import ZipFile

from heritage_quotes import Rate, fixed_quote, now_utc
from ownership import init_ownership, record_sale, history

ASSET_ID = "HERITAGE-REHEARSAL-0001"
SAMPLE_USD = {"SOL": "150", "BTC": "100000", "ETH": "2500"}
HASH = lambda value: sha256(value.encode()).hexdigest()
UI = Path(__file__).resolve().parents[1] / "heritage-rehearsal.html"


def sample_rate(asset, now):
    if asset not in SAMPLE_USD:
        raise ValueError("unsupported payment currency")
    return Rate(asset, Decimal(SAMPLE_USD[asset]), now, "Synthetic fixture; not a market price")


def demo_zip():
    out = BytesIO()
    with ZipFile(out, "w") as z:
        z.writestr("README.txt", "HERITAGE TEST ONLY / no artwork, copyright or real payment")
    return out.getvalue()


class Rehearsal:
    def __init__(self, *, test_chain=None):
        self.db = sqlite3.connect(":memory:", check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        init_ownership(self.db)
        self.lock = threading.RLock()
        self.invoices, self.receipts = {}, {}
        self.holder = None
        self.test_chain = test_chain

    def create(self, *, asset, alias=None, public_consent=False, seller_owner_token=None):
        now = now_utc()
        with self.lock:
            expected_owner_id = None
            if self.holder:
                if not isinstance(seller_owner_token, str) or not compare_digest(
                        HASH(seller_owner_token), self.holder["token_digest"]):
                    raise PermissionError("only the recorded demo holder can authorize resale")
                expected_owner_id = self.holder["id"]
            elif seller_owner_token:
                raise ValueError("there is no current holder")
            if type(public_consent) is not bool or (alias is not None and not isinstance(alias, str)):
                raise ValueError("invalid public display choice")
            if public_consent and (not alias or not 1 <= len(alias.strip()) <= 40):
                raise ValueError("enter an optional display alias of up to 40 characters")
            quote = fixed_quote(5000 if not self.holder else 6000, asset, sample_rate(asset, now), now=now)
            inv_id, access = secrets.token_urlsafe(18), secrets.token_urlsafe(24)
            self.invoices[inv_id] = {"quote": quote, "access_digest": HASH(access),
                                     "buyer_id": secrets.token_hex(16), "expected": expected_owner_id,
                                     "alias": alias.strip() if (public_consent and alias) else None,
                                     "consent": public_consent, "settled": False}
            return {"invoice_id": inv_id, "demo_access": access, "quote": quote,
                    "mode": "simulation-only", "status": "awaiting_simulation"}

    def settle(self, inv_id, access):
        """The fixture generates its own simulated finality. No client proof or RPC is accepted."""
        if not isinstance(inv_id, str) or not isinstance(access, str):
            raise PermissionError("invalid demo invoice capability")
        with self.lock:
            inv = self.invoices.get(inv_id)
            if not inv or not compare_digest(HASH(access), inv["access_digest"]):
                raise PermissionError("invalid demo invoice capability")
            if inv["settled"]:
                raise ValueError("simulation already recorded")
            quote = inv["quote"]
            now = now_utc()
            if now >= datetime.fromisoformat(quote["expires_at_utc"]):
                raise ValueError("demo quote expired")
            if (self.holder["id"] if self.holder else None) != inv["expected"]:
                raise ValueError("item was already transferred")
            payment_id = (self.test_chain(quote) if self.test_chain else "fixture:" + inv_id)
            event = record_sale(self.db, asset_id=ASSET_ID, verified_payment_id=payment_id,
                                new_owner_id=inv["buyer_id"], amount_minor=int(quote["amount_minor"]),
                                currency=quote["asset"], expected_owner_id=inv["expected"],
                                public_alias=inv["alias"], public_consent=inv["consent"])
            inv["settled"] = True
            owner_token, receipt_token = secrets.token_urlsafe(30), secrets.token_urlsafe(30)
            self.holder = {"id": inv["buyer_id"], "token_digest": HASH(owner_token)}
            self.receipts[HASH(receipt_token)] = demo_zip()
            return {"status": "simulated_paid", "mode": "simulation-only", "event": event,
                    "demo_owner_token": owner_token, "demo_download": "/demo/download/"+receipt_token}

    def public_history(self):
        with self.lock:
            return history(self.db, ASSET_ID)

    def download(self, token):
        with self.lock:
            data = self.receipts.pop(HASH(token), None)
            if data is None:
                raise PermissionError("download unavailable")
            return data


def make_server(port=0, rehearsal=None):
    rehearsal = rehearsal or Rehearsal()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            return  # Avoid logging demo receipt capabilities.

        def send(self, code, body, kind="application/json"):
            if isinstance(body, dict):
                body = json.dumps(body).encode()
            self.send_response(code)
            self.send_header("Content-Type", kind)
            self.send_header("Cache-Control", "no-store")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Content-Length", str(len(body)))
            if kind == "application/zip":
                self.send_header("Content-Disposition", 'attachment; filename="heritage-demo.zip"')
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            if self.path == "/":
                return self.send(200, UI.read_bytes(), "text/html; charset=utf-8")
            if self.path == f"/ownership/{ASSET_ID}":
                return self.send(200, {"mode": "simulation-only", "events": rehearsal.public_history()})
            if self.path.startswith("/demo/download/"):
                try:
                    return self.send(200, rehearsal.download(self.path.rsplit("/", 1)[1]), "application/zip")
                except PermissionError:
                    return self.send(403, {"error": "download unavailable"})
            return self.send(404, {"error": "not found"})

        def do_POST(self):
            expected_origin = f"http://127.0.0.1:{self.server.server_port}"
            if self.headers.get("Origin") != expected_origin:
                return self.send(403, {"error": "loopback origin required"})
            try:
                if self.headers.get_content_type() != "application/json":
                    raise ValueError("JSON required")
                length = int(self.headers.get("Content-Length", "0"))
                if not 1 <= length <= 4096:
                    raise ValueError("bad request length")
                body = json.loads(self.rfile.read(length))
                if not isinstance(body, dict):
                    raise ValueError("JSON object required")
                if self.path == "/demo/invoices":
                    return self.send(201, rehearsal.create(
                        asset=body["asset"], alias=body.get("alias"),
                        public_consent=body.get("public_consent", False),
                        seller_owner_token=body.get("seller_owner_token")))
                if self.path == "/demo/simulate":
                    return self.send(200, rehearsal.settle(body["invoice_id"], body["demo_access"]))
                return self.send(404, {"error": "not found"})
            except PermissionError as exc:
                return self.send(403, {"error": str(exc)})
            except (ValueError, KeyError, TypeError) as exc:
                return self.send(400, {"error": str(exc)})

    return ThreadingHTTPServer(("127.0.0.1", port), Handler)


if __name__ == "__main__":
    with make_server(int(sys.argv[1]) if len(sys.argv) > 1 else 8765) as service:
        print(f"Simulation only: http://127.0.0.1:{service.server_port}", flush=True)
        service.serve_forever()
