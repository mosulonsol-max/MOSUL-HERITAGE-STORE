"""Staged fixed-price order state for Genesis; no HTTP routes or live deployment."""
from contextlib import closing, contextmanager
from datetime import datetime
from hashlib import sha256
from hmac import compare_digest
from io import BytesIO
import json
import re
import secrets
import sqlite3
from zipfile import is_zipfile

from heritage_quotes import fixed_quote, now_utc
from native_payment_receipts import PaymentIntent, inspect_chain, verify
from ownership import init_ownership, record_sale, history

PRODUCT = "MOSUL-GENESIS-000001"
PRICE_USD_CENTS = 10_000
NETWORKS = {"SOL": "Solana mainnet", "BTC": "Bitcoin mainnet", "ETH": "Ethereum mainnet"}


def digest(text):
    return sha256(text.encode()).hexdigest()


class NotAvailable(ValueError):
    pass


class GenesisOrderBook:
    def __init__(self, db_path, *, recipients, terms_sha256, load_delivery, ready):
        # No default wallet addresses, no local synthetic proof fallback, no public routes.
        self.path = db_path
        self.recipients = dict(recipients)
        self.terms_hash = terms_sha256
        self.load_delivery = load_delivery
        self.ready = ready
        with closing(self.connect()) as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS genesis_direct_order (
                    slot INTEGER PRIMARY KEY CHECK(slot=1), order_id TEXT UNIQUE NOT NULL,
                    access_digest TEXT NOT NULL, buyer_id TEXT NOT NULL,
                    terms_hash TEXT NOT NULL, delivery_digest TEXT NOT NULL,
                    currency TEXT NOT NULL, recipient TEXT NOT NULL, amount_minor TEXT NOT NULL,
                    marker TEXT UNIQUE NOT NULL, issued INTEGER NOT NULL, expires INTEGER NOT NULL,
                    quote_json TEXT NOT NULL,
                    receipt TEXT UNIQUE
                );
                CREATE TABLE IF NOT EXISTS genesis_native_observations (
                    receipt_key TEXT PRIMARY KEY, order_id TEXT NOT NULL, first_seen INTEGER NOT NULL
                );
            """)
            init_ownership(db)
            db.commit()

    def connect(self):
        db = sqlite3.connect(self.path, timeout=5, isolation_level=None)
        db.row_factory = sqlite3.Row
        return db

    @contextmanager
    def write(self):
        with closing(self.connect()) as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                yield db
                db.commit()
            except BaseException:
                db.rollback()
                raise

    def package(self):
        # Caller configures the existing private delivery package verifier.
        payload = self.load_delivery()
        if not isinstance(payload, bytes) or not is_zipfile(BytesIO(payload)):
            raise NotAvailable("private digital package failed validation")
        return payload

    def issue(self, asset, *, buyer_id, accepted_terms_sha256, rate, now):
        if self.ready() is not True:
            raise NotAvailable("store release checks have not passed")
        if asset not in NETWORKS or asset not in self.recipients:
            raise NotAvailable("selected native payment asset is not configured")
        if (not isinstance(self.terms_hash, str) or not re.fullmatch("[a-f0-9]{64}", self.terms_hash)
                or self.terms_hash == "0"*64 or accepted_terms_sha256 != self.terms_hash):
            raise NotAvailable("exact operative terms must be accepted")
        if not isinstance(buyer_id, str) or not re.fullmatch("[a-zA-Z0-9_-]{16,80}", buyer_id):
            raise PermissionError("authenticated buyer required")
        attachment = sha256(self.package()).hexdigest()
        quote = fixed_quote(PRICE_USD_CENTS, asset, rate, now=now)
        marker = secrets.token_hex(32)
        order_id, access = secrets.token_urlsafe(18), secrets.token_urlsafe(32)
        issued = int(now.timestamp())
        expires = int(datetime.fromisoformat(quote["expires_at_utc"]).timestamp())
        recipient = self.recipients[asset]
        intent = PaymentIntent(asset, recipient, int(quote["amount_minor"]), marker, issued, expires)
        intent.validate()
        with self.write() as db:
            if db.execute("SELECT 1 FROM genesis_direct_order").fetchone() or history(db, PRODUCT):
                # Never recycle an expired reservation blindly: late/finality review is required.
                raise NotAvailable("piece is reserved, pending review, or already sold")
            db.execute("""
                INSERT INTO genesis_direct_order VALUES(1,?,?,?,?,?,?,?,?,?,?,?,?,NULL)
            """, (order_id, digest(access), buyer_id, self.terms_hash, attachment, asset,
                  recipient, quote["amount_minor"], marker, issued, expires,
                  json.dumps(quote, sort_keys=True)))
        return {**quote, "product": PRODUCT, "order_id": order_id, "access": access,
                "network_label": NETWORKS[asset], "recipient": recipient, "invoice_marker": marker}

    def _authorized(self, db, order_id, access):
        row = db.execute("SELECT * FROM genesis_direct_order WHERE order_id=?", (order_id,)).fetchone()
        if (row is None or not isinstance(access, str) or len(access) > 256
                or not compare_digest(row["access_digest"], digest(access))):
            raise PermissionError("order not available")
        return row

    def currency_for(self, order_id, access):
        with closing(self.connect()) as db:
            return self._authorized(db,order_id,access)["currency"]

    def observe(self, order_id, access, *, txid, rpc, clock=now_utc):
        """Persist first-seen after a trusted node proves this is an invoice candidate."""
        with closing(self.connect()) as db:
            row = self._authorized(db, order_id, access)
        intent = PaymentIntent(row["currency"], row["recipient"], int(row["amount_minor"]),
                               row["marker"], row["issued"], row["expires"])
        key = inspect_chain(intent, txid, rpc, final=False)
        checked_at = int(clock().timestamp())
        with self.write() as db:
            row = self._authorized(db, order_id, access)
            existing = db.execute("SELECT order_id,first_seen FROM genesis_native_observations WHERE receipt_key=?",
                                  (key,)).fetchone()
            if existing:
                if existing["order_id"] != order_id:
                    raise NotAvailable("receipt is already associated with a different order")
                return existing["first_seen"]
            if row["receipt"] or not row["issued"] <= checked_at < row["expires"]:
                raise NotAvailable("invoice closed before payment could be observed")
            db.execute("INSERT INTO genesis_native_observations VALUES (?,?,?)",
                       (key,order_id,checked_at))
        return checked_at

    def confirm_observed(self, order_id, access, *, txid, rpc, now=None):
        """Use only the durable server observation; finality is independently rechecked."""
        with closing(self.connect()) as db:
            row = self._authorized(db, order_id, access)
            normalized = txid if row["currency"] == "SOL" else txid.lower()
            key = row["currency"].lower() + ":mainnet:" + normalized
            time = db.execute(
                "SELECT first_seen FROM genesis_native_observations WHERE receipt_key=? AND order_id=?",
                (key,order_id)).fetchone()
            if time is None:
                raise NotAvailable("payment has not been observed for this order")
        return self.confirm(order_id,access,txid=txid,server_first_seen_at=time["first_seen"],rpc=rpc,now=now)

    def confirm(self, order_id, access, *, txid, server_first_seen_at, rpc, now=None):
        # Only server-side observations can supply first-seen. Do not expose this method as-is to browsers.
        with closing(self.connect()) as db:
            row = self._authorized(db, order_id, access)
            if row["receipt"]:
                normalized = txid if row["currency"] == "SOL" else txid.lower()
                if row["receipt"] != row["currency"].lower() + ":mainnet:" + normalized:
                    raise NotAvailable("order already has a different confirmed receipt")
                return history(db, PRODUCT)[0]
        intent = PaymentIntent(row["currency"], row["recipient"], int(row["amount_minor"]),
                               row["marker"], row["issued"], row["expires"])
        receipt = verify(intent, txid, server_first_seen_at, rpc)
        if sha256(self.package()).hexdigest() != row["delivery_digest"]:
            raise NotAvailable("paid order requires delivery package recovery")
        with self.write() as db:
            live = self._authorized(db, order_id, access)
            if live["receipt"]:
                if live["receipt"] != receipt:
                    raise NotAvailable("order already has a different confirmed receipt")
                return history(db, PRODUCT)[0]
            event = record_sale(db, asset_id=PRODUCT, verified_payment_id=receipt,
                                new_owner_id=row["buyer_id"], amount_minor=int(row["amount_minor"]),
                                currency=row["currency"], occurred_at=now or now_utc())
            db.execute("UPDATE genesis_direct_order SET receipt=? WHERE order_id=?", (receipt, order_id))
            return event

    def paid_receipt(self, order_id, access):
        """Return only buyer-visible receipt fields for a settled, authorized order."""
        with closing(self.connect()) as db:
            row = self._authorized(db, order_id, access)
            if not row["receipt"]:
                raise PermissionError("receipt locked until payment is verified")
            sale = history(db, PRODUCT)[0]
            quote = json.loads(row["quote_json"])
            return {"status": "verified", "product": PRODUCT, "order_id": order_id,
                    "asset": row["currency"], "amount": quote["amount"],
                    "reference_usd": quote["reference_usd"], "settled_at": sale["occurred_at"]}

    def deliver(self, order_id, access):
        with closing(self.connect()) as db:
            row = self._authorized(db, order_id, access)
            if not row["receipt"]:
                raise PermissionError("download locked until payment is verified")
        payload = self.package()
        if sha256(payload).hexdigest() != row["delivery_digest"]:
            raise NotAvailable("paid order requires delivery package recovery")
        return payload
