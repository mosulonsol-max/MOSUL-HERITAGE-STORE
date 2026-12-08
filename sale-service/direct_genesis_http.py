"""Loopback-only integration boundary for the direct Genesis order book.

Do not expose this test boundary through a reverse proxy. It deliberately
does not generate transactions or expose a public release/configuration path.
"""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import re

from direct_genesis import NotAvailable, NETWORKS, PRICE_USD_CENTS, PRODUCT
from native_payment_receipts import Unverified

ORDER = re.compile(r"/orders/([a-zA-Z0-9_-]{24})/(observe|confirm|download)")


def loopback_server(*, orders, authenticate, rate_for, rpc_for, clock, port=0):
    """Integrate test dependencies at the server boundary, never in request JSON.

    authenticate(handler) returns the authenticated buyer ID used at issue.
    The authenticated buyer can submit a candidate txid. The order book
    persists a server timestamp only after verifying it with a trusted node.
    """
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            return

        def send_content(self, code, payload, mime="application/json"):
            if isinstance(payload, dict):
                payload = json.dumps(payload).encode()
            self.send_response(code)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(payload)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("X-Content-Type-Options", "nosniff")
            if mime == "application/zip":
                self.send_header("Content-Disposition", 'attachment; filename="Genesis-000001.zip"')
            self.end_headers()
            self.wfile.write(payload)

        def access(self):
            auth = self.headers.get("Authorization", "")
            if not re.fullmatch(r"Bearer [a-zA-Z0-9_-]{43}", auth):
                raise PermissionError
            return auth[7:]

        def body(self, fields):
            if self.headers.get_content_type() != "application/json":
                raise ValueError
            size = int(self.headers.get("Content-Length", 0))
            if not 1 <= size <= 2048:
                raise ValueError
            content = json.loads(self.rfile.read(size))
            if not isinstance(content, dict) or set(content) != fields:
                raise ValueError
            if not all(isinstance(v, str) for v in content.values()):
                raise ValueError
            return content

        def do_GET(self):
            if self.path == "/status":
                return self.send_content(200, {"environment":"local-test-only", "product":PRODUCT,
                                               "reference_usd_cents":PRICE_USD_CENTS,
                                               "public_payment":False})
            match = ORDER.fullmatch(self.path)
            if not match or match[2] != "download":
                return self.send_content(404, {"error":"not found"})
            try:
                payload = orders.deliver(match[1], self.access())
                return self.send_content(200,payload,"application/zip")
            except PermissionError:
                return self.send_content(403,{"error":"download not authorized"})
            except NotAvailable:
                return self.send_content(503,{"error":"delivery not available"})

        def do_POST(self):
            if self.headers.get("Origin") != f"http://127.0.0.1:{self.server.server_port}":
                return self.send_content(403,{"error":"local checkout origin required"})
            try:
                if self.path == "/orders":
                    body = self.body({"currency","terms_sha256"})
                    currency = body["currency"]
                    if currency not in NETWORKS:
                        raise ValueError
                    buyer = authenticate(self)
                    if not buyer:
                        raise PermissionError
                    return self.send_content(201,orders.issue(currency,buyer_id=buyer,
                               accepted_terms_sha256=body["terms_sha256"],rate=rate_for(currency),now=clock()))
                match = ORDER.fullmatch(self.path)
                if match and match[2] in ("observe","confirm"):
                    body = self.body({"txid"})
                    credential = self.access()
                    currency = orders.currency_for(match[1],credential)
                    rpc = rpc_for(currency)
                    if match[2] == "observe":
                        first_seen = orders.observe(match[1],credential,txid=body["txid"],rpc=rpc,clock=clock)
                        return self.send_content(200,{"status":"observed_not_paid","first_seen":first_seen})
                    event = orders.confirm_observed(match[1],credential,txid=body["txid"],rpc=rpc,now=clock())
                    return self.send_content(200,{"event":event,"download":"/orders/"+match[1]+"/download"})
                return self.send_content(404,{"error":"not found"})
            except PermissionError:
                return self.send_content(403,{"error":"order not authorized"})
            except Unverified:
                return self.send_content(409,{"error":"payment is not verified"})
            except NotAvailable:
                return self.send_content(409,{"error":"checkout unavailable or order already reserved"})
            except (ValueError, TypeError, KeyError):
                return self.send_content(400,{"error":"invalid order request"})

    return ThreadingHTTPServer(("127.0.0.1",port), Handler)
