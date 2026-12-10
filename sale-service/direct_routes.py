"""Production-bound direct order routes. Explicit parked default, no test receipts."""
from datetime import datetime, timezone
import hashlib
import json
import re
import secrets
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

from direct_genesis import GenesisOrderBook, NETWORKS, NotAvailable, PRODUCT
from direct_delivery_candidate import PATH as PACKAGE
from delivery import load_private_package
from heritage_quotes import exchange_rate, now_utc
from native_payment_receipts import MAINNET, PaymentIntent, Unverified
from native_rpc import BitcoinEsplora, NativeReadRPC, NodeUnavailable

ID = re.compile(r"/direct/orders/([a-zA-Z0-9_-]{24})/(observe|confirm|download|receipt)")
TERMS_PATH = "/direct/terms"
ORIGIN = "https://mosulonsol-max.github.io"
ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"


def b58(value):
    n=0
    for digit in value:
        n=58*n+ALPHABET.index(digit)
    return bytes(len(value)-len(value.lstrip("1")))+n.to_bytes((n.bit_length()+7)//8,"big")


def require(ok):
    if not ok:
        raise ValueError("direct checkout release is not authorized")


def validate_seller(env,product,recipients):
    route="".join(f"{k}:{recipients[k]}\n" for k in ("SOL","BTC","ETH"))
    digest=hashlib.sha256(route.encode()).hexdigest()
    proof=json.loads(env["DIRECT_SELLER_PROOF_JSON"])
    require(proof["asset"]==PRODUCT and proof["purpose"]=="seller-direct-sale"
            and proof["network"]=="solana" and proof["version"]==1
            and proof["address"]==recipients["SOL"]
            and proof["terms_sha256"]==product["terms_sha256"]
            and proof["routing_sha256"]==product["routing_sha256"]==digest)
    nonce=proof["challenge"]
    require(re.fullmatch(r"[a-f0-9]{24}",nonce) and nonce==env["DIRECT_SELLER_CHALLENGE"])
    accepted=datetime.fromisoformat(env["DIRECT_SELLER_ACCEPTED_AT"].replace("Z","+00:00"))
    expiry=datetime.fromisoformat(proof["expires"].replace("Z","+00:00"))
    require(accepted.tzinfo and expiry.tzinfo and accepted<=now_utc() and accepted<expiry)
    body="\n".join((
        "Heritage | Seller direct-sale authorization | v1",
        "Site: https://mosulonsol-max.github.io/MOSUL-HERITAGE-STORE/",
        "Record: "+PRODUCT,
        "Seller signing wallet: "+proof["address"],
        "Fixed price: USD 100.00",
        "Networks: SOL/Solana mainnet; BTC/Bitcoin mainnet; ETH/Ethereum mainnet",
        "Terms SHA-256: "+proof["terms_sha256"],
        "Receiving configuration SHA-256: "+proof["routing_sha256"],
        "Challenge: "+nonce,
        "Expires (UTC): "+proof["expires"],
        "I authorize these exact terms and previously approved receiving configuration for the direct sale of Genesis 000001, subject to independent release checks.",
        "This message does not activate checkout, move funds, or waive consumer rights.",
    ))
    Ed25519PublicKey.from_public_bytes(b58(proof["address"])).verify(b58(proof["signature"]),body.encode())


class Runtime:
    def __init__(self,book,nodes,terms,terms_hash):
        self.book,self.nodes,self.terms,self.terms_hash=book,nodes,terms,terms_hash


def load_runtime(env, products, db, delivery_report):
    if env.get("DIRECT_ORDERS_ENABLED")!="1":
        return None, ["orders_switch_off"]
    if delivery_report.get("delivery_probe")!="verified":
        return None, ["direct_delivery_unverified"]
    try:
        product=json.loads((products/"direct-product.json").read_text())
        assets=json.loads((products/"direct-assets.json").read_text())
        digest=assets["delivery_package"]["encrypted_artifact_sha256"]
        if (env.get("DIRECT_LIVE_E2E_APPROVED")!=digest
                or env.get("DIRECT_SELLER_DISCLOSURE_APPROVED")!=product["terms_sha256"]):
            return None, ["live_checkout_test_or_disclosure_not_approved"]
        terms=env["DIRECT_FINAL_TERMS_TEXT"].encode("utf-8")
        require(hashlib.sha256(terms).hexdigest()==product["terms_sha256"])
        destinations={asset:env[f"DIRECT_{asset}_RECIPIENT"] for asset in NETWORKS}
        validate_seller(env,product,destinations)
        nodes={asset:NativeReadRPC(asset,env[f"DIRECT_{asset}_RPC_HTTPS"],
                                  authorization=env.get(f"DIRECT_{asset}_RPC_AUTH") or None)
               for asset in NETWORKS if asset != "BTC" or env.get("DIRECT_BTC_RPC_HTTPS")}
        if "BTC" not in nodes:
            nodes["BTC"] = BitcoinEsplora()
        for asset,destination in destinations.items():
            PaymentIntent(asset,destination,1,"0"*64,1,2).validate()
        # Confirm that each configured node really points at its approved mainnet.
        require(nodes["SOL"]("getGenesisHash",[])==MAINNET["SOL"])
        require(nodes["ETH"]("eth_chainId",[])==MAINNET["ETH"])
        require(nodes["BTC"]("getblockchaininfo",[])["chain"]==MAINNET["BTC"])
        def fetch_package():
            meta=assets["delivery_package"]
            return load_private_package(PACKAGE,signing_seed_b64=env["ARTWORK_SIGNING_KEY_B64"],
                        expected_encrypted_sha256=meta["encrypted_artifact_sha256"],
                        expected_package_sha256=meta["sha256"],product_id=PRODUCT)
        book=GenesisOrderBook(db,recipients=destinations,terms_sha256=product["terms_sha256"],
                              load_delivery=fetch_package,ready=lambda: True)
        return Runtime(book,nodes,terms,product["terms_sha256"]), []
    except Exception:
        # Malformed config or external RPC failure stays closed; no private details.
        return None, ["signed_terms_or_network_configuration_not_ready"]


def handle(handler, method, path, runtime, readiness):
    if path=="/direct/readiness" and method=="GET":
        return handler._json(200,readiness)
    if path==TERMS_PATH and method=="GET" and runtime is not None:
        return binary(handler,runtime.terms,"text/plain; charset=utf-8")
    origin=handler.headers.get("Origin")
    if origin!=ORIGIN:
        return handler._json(403,{"error":"checkout origin not allowed"})
    if runtime is None:
        return handler._json(503,{"error":"direct checkout is not open"})
    try:
        if method=="POST" and path=="/direct/orders":
            data=handler._body()
            if set(data)!= {"currency","terms_sha256"} or data["currency"] not in NETWORKS:
                return handler._json(400,{"error":"choose a native payment asset"})
            return handler._json(201,runtime.book.issue(data["currency"],buyer_id=secrets.token_hex(24),
               accepted_terms_sha256=data["terms_sha256"],rate=exchange_rate(data["currency"]),now=now_utc()))
        m=ID.fullmatch(path)
        if not m:
            return handler._json(404,{"error":"order route unavailable"})
        order_id,step=m.groups()
        auth=handler.headers.get("Authorization","")
        if not re.fullmatch(r"Bearer [a-zA-Z0-9_-]{43}",auth):
            raise PermissionError
        token=auth[7:]
        if method=="GET" and step=="receipt":
            return binary(handler,json.dumps(runtime.book.paid_receipt(order_id,token),separators=(",",":")).encode(), "application/json")
        if method=="GET" and step=="download":
            return binary(handler,runtime.book.deliver(order_id,token),"application/zip")
        if method!="POST" or step not in ("observe","confirm"):
            return handler._json(405,{"error":"method unavailable"})
        data=handler._body()
        if set(data)!={"txid"} or not isinstance(data["txid"],str):
            return handler._json(400,{"error":"submit only the transaction reference"})
        node=runtime.nodes[runtime.book.currency_for(order_id,token)]
        if step=="observe":
            runtime.book.observe(order_id,token,txid=data["txid"],rpc=node,clock=now_utc)
            return handler._json(200,{"status":"observed_not_paid"})
        event=runtime.book.confirm_observed(order_id,token,txid=data["txid"],rpc=node,now=now_utc())
        return handler._json(200,{"status":"verified","event":event,
                                 "download":"/direct/orders/"+order_id+"/download"})
    except PermissionError:
        return handler._json(403,{"error":"order access denied"})
    except (OSError,NodeUnavailable):
        return handler._json(503,{"error":"checkout temporarily unavailable"})
    except (KeyError,TypeError,ValueError,Unverified,NotAvailable):
        return handler._json(409,{"error":"order unavailable or payment not yet verified"})


def binary(handler,data,kind):
    handler.send_response(200)
    handler.send_header("Content-Type",kind)
    handler.send_header("Content-Length",str(len(data)))
    handler.send_header("Cache-Control","no-store")
    handler.send_header("X-Content-Type-Options","nosniff")
    if kind=="application/zip":
        handler.send_header("Content-Disposition",'attachment; filename="Genesis-000001.zip"')
    handler.end_headers()
    handler.wfile.write(data)
