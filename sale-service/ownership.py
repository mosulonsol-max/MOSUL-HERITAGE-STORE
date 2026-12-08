"""Server-side ownership chain for verified in-platform sales, not copyright.

Create a record only after independently verifying a final unique payment and
the buyer's identity; for resale also verify the current owner's authorization.
The server must obtain demonstrable, explicit consent to publish an alias.
Never pass browser-supplied identity, previous-owner IDs, or payment assertions
straight through. Events are written atomically and expose a restricted view.
"""
from __future__ import annotations

import datetime as dt
import re
import sqlite3
import unicodedata

_ASSET = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,79}", re.ASCII)
_CURRENCY = re.compile(r"[A-Z][A-Z0-9]{1,11}", re.ASCII)
_MAX_AMOUNT = 10**64 - 1


def init_ownership(db: sqlite3.Connection) -> None:
    # Individual execute calls must not implicitly commit an enclosing sale.
    db.execute("""
        CREATE TABLE IF NOT EXISTS ownership_events (
            asset_id TEXT NOT NULL,
            sequence INTEGER NOT NULL CHECK(sequence >= 1),
            kind TEXT NOT NULL CHECK(kind IN ('primary_sale', 'resale')),
            previous_owner_id TEXT,
            new_owner_id TEXT NOT NULL,
            verified_payment_id TEXT NOT NULL UNIQUE,
            amount_minor TEXT NOT NULL,
            currency TEXT NOT NULL,
            occurred_at TEXT NOT NULL,
            public_alias TEXT,
            PRIMARY KEY(asset_id, sequence),
            CHECK(previous_owner_id IS NULL OR previous_owner_id <> new_owner_id),
            CHECK((kind='primary_sale' AND sequence=1 AND previous_owner_id IS NULL)
                  OR (kind='resale' AND sequence>1 AND previous_owner_id IS NOT NULL))
        )
    """)
    for operation in ("UPDATE", "DELETE"):
        db.execute(f"""
            CREATE TRIGGER IF NOT EXISTS ownership_events_no_{operation.lower()}
            BEFORE {operation} ON ownership_events
            BEGIN SELECT RAISE(ABORT, 'ownership events are append-only'); END
        """)


def _validate_asset(asset_id: str) -> str:
    if not isinstance(asset_id, str) or not _ASSET.fullmatch(asset_id):
        raise ValueError("invalid asset identifier")
    return asset_id


def _private_identifier(value: str) -> str:
    if not isinstance(value, str) or not (1 <= len(value) <= 256) or not value.isascii() or any(
        ord(char) < 33 or ord(char) > 126 for char in value
    ):
        raise ValueError("invalid internal sale identifier")
    return value


def _alias(value: str | None, consent: bool) -> str | None:
    if consent is not True:
        return None
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValueError("invalid display alias")
    value = unicodedata.normalize("NFKC", value).strip(" ")
    if (not 1 <= len(value) <= 64 or not any(unicodedata.category(c)[0] in "LN" for c in value)
            or any(c not in " ._-'’" and unicodedata.category(c)[0] not in "LMN" for c in value)):
        raise ValueError("choose a short display alias without links, emails, or control characters")
    return value


def _as_public(row: tuple) -> dict:
    keys = ("sequence", "kind", "occurred_at", "amount_minor", "currency", "public_alias")
    return dict(zip(keys, row[:6]))


def history(db: sqlite3.Connection, asset_id: str) -> list[dict]:
    asset_id = _validate_asset(asset_id)
    return [
        _as_public(tuple(row)) for row in db.execute("""
            SELECT sequence, kind, occurred_at, amount_minor, currency, public_alias
            FROM ownership_events WHERE asset_id=? ORDER BY sequence
        """, (asset_id,))
    ]


def record_sale(
    db: sqlite3.Connection, *, asset_id: str, verified_payment_id: str, new_owner_id: str,
    amount_minor: int, currency: str, occurred_at: dt.datetime | None = None,
    expected_owner_id: str | None = None, public_alias: str | None = None,
    public_consent: bool = False,
) -> dict:
    asset_id = _validate_asset(asset_id)
    verified_payment_id = _private_identifier(verified_payment_id)
    new_owner_id = _private_identifier(new_owner_id)
    if expected_owner_id is not None:
        expected_owner_id = _private_identifier(expected_owner_id)
    if expected_owner_id == new_owner_id:
        raise ValueError("resale must transfer to a different owner")
    if type(amount_minor) is not int or not (1 <= amount_minor <= _MAX_AMOUNT):
        raise ValueError("sale amount must be a positive integer in minor units")
    if not isinstance(currency, str) or not _CURRENCY.fullmatch(currency):
        raise ValueError("invalid sale currency")
    alias = _alias(public_alias, public_consent)
    if occurred_at is not None and (
        not isinstance(occurred_at, dt.datetime) or occurred_at.utcoffset() is None
    ):
        raise ValueError("sale timestamp requires an explicit timezone")
    effective_at = occurred_at or dt.datetime.now(dt.timezone.utc)
    timestamp = effective_at.astimezone(dt.timezone.utc).isoformat(timespec="microseconds")
    amount_text = str(amount_minor)
    started = not db.in_transaction
    if started:
        # Serialize standalone writers before examining the current owner.
        db.execute("BEGIN IMMEDIATE")
    db.execute("SAVEPOINT record_ownership_sale")
    try:
        replay = db.execute("""
            SELECT sequence, kind, occurred_at, amount_minor, currency, public_alias,
                   asset_id, previous_owner_id, new_owner_id
            FROM ownership_events WHERE verified_payment_id=?
        """, (verified_payment_id,)).fetchone()
        if replay is not None:
            if tuple(replay)[3:] != (amount_text, currency, alias, asset_id, expected_owner_id, new_owner_id):
                raise ValueError("payment was already recorded for a different sale")
            result = _as_public(tuple(replay))
        else:
            prior = db.execute("""
                SELECT sequence, new_owner_id, occurred_at
                FROM ownership_events WHERE asset_id=? ORDER BY sequence DESC LIMIT 1
            """, (asset_id,)).fetchone()
            if (prior is None and expected_owner_id is not None) or (
                prior is not None and prior[1] != expected_owner_id
            ):
                raise PermissionError("sale was not authorized by the current recorded owner")
            if prior is not None and timestamp < prior[2]:
                raise ValueError("resale timestamp predates the prior recorded sale")
            seq = prior[0] + 1 if prior is not None else 1
            kind = "resale" if prior is not None else "primary_sale"
            db.execute("""
                INSERT INTO ownership_events
                    (asset_id, sequence, kind, previous_owner_id, new_owner_id,
                     verified_payment_id, amount_minor, currency, occurred_at, public_alias)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """, (asset_id, seq, kind, expected_owner_id, new_owner_id,
                  verified_payment_id, amount_text, currency, timestamp, alias))
            result = _as_public((seq, kind, timestamp, amount_text, currency, alias))
    except BaseException:
        db.execute("ROLLBACK TO record_ownership_sale")
        db.execute("RELEASE record_ownership_sale")
        if started:
            db.rollback()
        raise
    db.execute("RELEASE record_ownership_sale")
    if started:
        db.commit()
    return result
