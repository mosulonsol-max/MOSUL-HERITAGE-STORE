"""Strict native-chain receipt inspection. Not wired to a public checkout.

The caller supplies a trusted, server-configured read-only RPC and a persisted
invoice (never a browser-provided recipient, amount, currency, clock or marker).
First-seen time must come from the store's own chain watcher and survive retries.
"""
from dataclasses import dataclass
from decimal import Decimal
import re


MAINNET = {
    "SOL": "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d",
    "ETH": "0x1",
    "BTC": "main",
}
MEMO_PROGRAM = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"
SYSTEM_PROGRAM = "11111111111111111111111111111111"
COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111"
BASE58 = r"[1-9A-HJ-NP-Za-km-z]"


class Unverified(ValueError):
    pass


def require(condition, details):
    if not condition:
        raise Unverified(details)


def qty(value):
    require(isinstance(value, str) and re.fullmatch(r"0x(?:0|[1-9a-fA-F][0-9a-fA-F]*)", value), "bad RPC quantity")
    return int(value, 16)


@dataclass(frozen=True)
class PaymentIntent:
    currency: str
    recipient: str
    amount_minor: int
    invoice_marker: str  # 32-byte unique random value, lower-case hex.
    issued_at: int
    expires_at: int

    def validate(self):
        patterns = {"SOL": BASE58 + "{32,44}", "BTC": r"bc1p[023456789acdefghjklmnpqrstuvwxyz]{58}",
                    "ETH": r"0x[0-9a-fA-F]{40}"}
        require(self.currency in patterns, "currency unavailable")
        require(re.fullmatch(patterns[self.currency], self.recipient), "wrong address format for network")
        require(type(self.amount_minor) is int and self.amount_minor > 0, "amount must be positive minor units")
        require(re.fullmatch("[0-9a-f]{64}", self.invoice_marker), "invalid invoice marker")
        require(type(self.issued_at) is int and type(self.expires_at) is int
                and self.expires_at > self.issued_at, "invalid invoice window")


def verify(intent, txid, first_seen_at, rpc):
    """Return canonical receipt key; caller must reserve it and deliver atomically.

    The first-seen record must come from the server, for this exact transaction
    and invoice. Missing or malformed RPC replies fail closed.
    """
    intent.validate()
    require(type(first_seen_at) is int and intent.issued_at <= first_seen_at < intent.expires_at,
            "payment was not observed during quote window")
    return inspect_chain(intent, txid, rpc, final=True)


def inspect_chain(intent, txid, rpc, *, final):
    """Read the same transaction identity and invoice data before or after finality."""
    intent.validate()
    try:
        if intent.currency == "SOL":
            require(re.fullmatch(BASE58 + "{64,88}", txid), "invalid Solana signature")
            solana(intent, txid, rpc, final=final)
        elif intent.currency == "ETH":
            require(re.fullmatch(r"0x[0-9a-fA-F]{64}", txid), "invalid Ethereum hash")
            txid = txid.lower()
            ethereum(intent, txid, rpc, final=final)
        else:
            require(re.fullmatch(r"[0-9a-fA-F]{64}", txid), "invalid Bitcoin txid")
            txid = txid.lower()
            bitcoin(intent, txid, rpc, final=final)
    except (KeyError, IndexError, TypeError, AttributeError, ArithmeticError) as exc:
        raise Unverified("incomplete or malformed chain receipt") from exc
    return intent.currency.lower() + ":mainnet:" + txid


def solana(intent, txid, rpc, *, final=True):
    require(rpc("getGenesisHash", []) == MAINNET["SOL"], "wrong Solana network")
    txn = rpc("getTransaction", [txid, {"encoding": "jsonParsed", "commitment": "finalized" if final else "confirmed",
                                       "maxSupportedTransactionVersion": 0}])
    require(isinstance(txn, dict) and txn["meta"]["err"] is None, "Solana transfer not final or failed")
    require(txn["transaction"]["signatures"][0] == txid, "wrong Solana receipt")
    msg = txn["transaction"]["message"]
    actions = [i for i in msg["instructions"] if i["programId"] != COMPUTE_BUDGET]
    require(len(actions) == 2, "expected only transfer and memo")
    transfers = [i for i in actions if i["programId"] == SYSTEM_PROGRAM and i["parsed"]["type"] == "transfer"]
    memos = [i for i in actions if i["programId"] == MEMO_PROGRAM and i["parsed"] == "heritage:" + intent.invoice_marker]
    require(len(transfers) == len(memos) == 1, "missing invoice memo or native transfer")
    info = transfers[0]["parsed"]["info"]
    keys = {x["pubkey"] for x in msg["accountKeys"] if x["signer"] is True}
    require(info["source"] in keys and info["source"] != intent.recipient, "invalid SOL payer")
    require(info["destination"] == intent.recipient and type(info["lamports"]) is int
            and info["lamports"] == intent.amount_minor, "SOL recipient or amount mismatch")
    require(not txn["meta"].get("innerInstructions"), "unexpected inner transfer")


def ethereum(intent, txid, rpc, *, final=True):
    require(rpc("eth_chainId", []) == MAINNET["ETH"], "wrong Ethereum network")
    tx = rpc("eth_getTransactionByHash", [txid])
    require(isinstance(tx, dict) and tx["hash"] == txid, "Ethereum transfer missing or mismatched")
    to = intent.recipient.lower()
    require(tx["to"].lower() == to and tx["from"].lower() != to
            and qty(tx["value"]) == intent.amount_minor
            and tx["input"] == "0x" + intent.invoice_marker, "ETH invoice, recipient, or amount mismatch")
    if not final:
        return  # Observed, not paid. The pending transaction can still disappear or revert.
    receipt = rpc("eth_getTransactionReceipt", [txid])
    require(isinstance(receipt, dict) and receipt["status"] == "0x1",
            "Ethereum transfer missing or failed")
    require(receipt["transactionHash"] == txid and receipt["to"].lower() == to, "wrong Ethereum receipt")
    require(tx["blockHash"] == receipt["blockHash"] and tx["blockNumber"] == receipt["blockNumber"],
            "inconsistent Ethereum inclusion")
    canonical = rpc("eth_getBlockByNumber", [receipt["blockNumber"], False])
    finalized = rpc("eth_getBlockByNumber", ["finalized", False])
    require(canonical["hash"] == receipt["blockHash"] and txid in canonical["transactions"]
            and qty(receipt["blockNumber"]) <= qty(finalized["number"]), "Ethereum payment not finalized")
    require(rpc("eth_getCode", [to, receipt["blockNumber"]]) == "0x", "ETH recipient is not a plain wallet")


def bitcoin(intent, txid, rpc, *, final=True):
    require(rpc("getblockchaininfo", [])["chain"] == MAINNET["BTC"], "wrong Bitcoin network")
    tx = rpc("getrawtransaction", [txid, True])
    require(isinstance(tx, dict) and tx["txid"] == txid, "Bitcoin transfer missing or mismatched")
    if final:
        require(tx.get("confirmations", 0) >= 6, "Bitcoin transfer not confirmed")
        header = rpc("getblockheader", [tx["blockhash"], True])
        require(header["hash"] == tx["blockhash"] and header["confirmations"] >= 6
                and rpc("getblockhash", [header["height"]]) == tx["blockhash"], "Bitcoin block not on best chain")
    require(tx["vin"] and not any("coinbase" in i for i in tx["vin"]), "not a buyer transfer")
    pay = []
    markers = []
    for output in tx["vout"]:
        script = output["scriptPubKey"]
        raw = output["value"]
        require(not isinstance(raw, (float, bool)), "parse Bitcoin RPC values with Decimal")
        value = Decimal(raw) * 100_000_000
        require(value.is_finite() and value >= 0 and value == value.to_integral_value(), "invalid satoshi value")
        if script.get("address") == intent.recipient:
            pay.append(value)
        if script.get("type") == "nulldata":
            markers.append((script.get("hex"), value))
    # Wallets with a text-only memo API carry the same exact 32-byte nonce as 64 ASCII hex digits.
    reference_scripts = {"6a20" + intent.invoice_marker, "6a40" + intent.invoice_marker.encode("ascii").hex()}
    require(pay == [intent.amount_minor] and len(markers) == 1
            and markers[0][0] in reference_scripts and markers[0][1] == 0,
            "BTC invoice, recipient, or amount mismatch")
