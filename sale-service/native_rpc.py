"""Server-only HTTPS transport for read-only native receipt verification."""
from decimal import Decimal
import json
import re
import secrets
from urllib.parse import urlsplit
from urllib.request import Request, build_opener, HTTPRedirectHandler

METHODS = {
    "SOL": frozenset(("getGenesisHash","getTransaction")),
    "BTC": frozenset(("getblockchaininfo","getrawtransaction","getblockheader","getblockhash")),
    "ETH": frozenset(("eth_chainId","eth_getTransactionByHash","eth_getTransactionReceipt",
                      "eth_getBlockByNumber","eth_getCode")),
}
MAX_RESPONSE=16_000_000


class NodeUnavailable(ValueError):
    pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class NativeReadRPC:
    """Use screened operator configuration, not a URL or token supplied by a buyer."""
    def __init__(self, currency, endpoint, *, authorization=None, opener=None):
        route=urlsplit(endpoint)
        if currency not in METHODS:
            raise ValueError("unsupported native network")
        if (route.scheme!="https" or not route.hostname or route.username or route.password
                or route.fragment or not re.fullmatch(r"[a-zA-Z0-9.-]+",route.hostname)):
            raise ValueError("node configuration requires an HTTPS endpoint without embedded credentials")
        if authorization is not None and (
            not isinstance(authorization,str) or not re.fullmatch(r"(?:Basic|Bearer) [A-Za-z0-9+/=_\-.~]{1,1024}",authorization)
        ):
            raise ValueError("invalid operator authorization")
        self.currency=currency
        self.endpoint=endpoint
        self.authorization=authorization
        self.opener=opener or build_opener(NoRedirect())

    def __call__(self,method,params):
        if method not in METHODS[self.currency] or not isinstance(params,list):
            raise ValueError("RPC method not allowed for payment verification")
        ident=secrets.token_hex(12)
        body=json.dumps({"jsonrpc":"2.0","id":ident,"method":method,"params":params},separators=(",",":")).encode()
        headers={"Content-Type":"application/json","Accept":"application/json"}
        if self.authorization:
            headers["Authorization"]=self.authorization
        request=Request(self.endpoint,method="POST",headers=headers,data=body)
        try:
            with self.opener.open(request,timeout=8) as r:
                if r.status!=200:
                    raise NodeUnavailable("network verifier did not respond")
                raw=r.read(MAX_RESPONSE+1)
                if len(raw)>MAX_RESPONSE:
                    raise NodeUnavailable("network verifier response is too large")
            data=json.loads(raw,parse_float=Decimal)
        except (OSError,ValueError,UnicodeError):
            raise NodeUnavailable("network verifier temporarily unavailable") from None
        if not isinstance(data,dict) or data.get("id")!=ident or data.get("error") is not None or "result" not in data:
            raise NodeUnavailable("network verifier did not return a matching reply")
        return data["result"]


class BitcoinEsplora:
    """Read-only Bitcoin Core-shaped interface; require two independent views."""
    MAINNET_GENESIS = "000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f"
    SERVICES = ("https://blockstream.info/api", "https://mempool.space/api")

    def __init__(self, *, opener=None):
        self.opener = opener or build_opener(NoRedirect())

    def _get(self, base, path, *, as_json=False):
        req = Request(base + path, headers={"Accept": "application/json" if as_json else "text/plain"})
        try:
            with self.opener.open(req, timeout=5) as response:
                raw = response.read(MAX_RESPONSE + 1)
                if response.status != 200 or len(raw) > MAX_RESPONSE:
                    raise ValueError
            return json.loads(raw, parse_float=Decimal) if as_json else raw.decode("ascii").strip()
        except (OSError, ValueError, UnicodeError):
            raise NodeUnavailable("Bitcoin verification source temporarily unavailable") from None

    @staticmethod
    def _hash(value):
        if not isinstance(value, str) or not re.fullmatch(r"[a-f0-9]{64}", value):
            raise ValueError("invalid Bitcoin hash")
        return value

    @staticmethod
    def _height(value):
        if type(value) is not int or not 0 <= value < 100_000_000:
            raise ValueError("invalid Bitcoin height")
        return value

    def _transactions(self, txid):
        def convert(base):
            tx = self._get(base, "/tx/" + txid, as_json=True)
            if tx["txid"] != txid or not isinstance(tx["vin"], list) or not isinstance(tx["vout"], list):
                raise ValueError("invalid Bitcoin transaction")
            if any(type(i["is_coinbase"]) is not bool for i in tx["vin"]):
                raise ValueError("invalid Bitcoin input")
            vin = [{"coinbase": True} if i["is_coinbase"] else {} for i in tx["vin"]]
            vout = []
            for o in tx["vout"]:
                value = o["value"]
                script = o["scriptpubkey"]
                if type(value) is not int or not 0 <= value <= 21_000_000 * 10**8:
                    raise ValueError("invalid Bitcoin amount")
                if not isinstance(script, str) or not re.fullmatch(r"(?:[a-f0-9]{2})*", script):
                    raise ValueError("invalid Bitcoin script")
                vout.append({"value": Decimal(value).scaleb(-8), "scriptPubKey": {
                    "address": o.get("scriptpubkey_address"), "hex": script,
                    "type": "nulldata" if script.startswith("6a") else "other",
                }})
            status = tx["status"]
            if type(status["confirmed"]) is not bool:
                raise ValueError("invalid Bitcoin status")
            inclusion = None
            if status["confirmed"]:
                inclusion = (self._height(status["block_height"]), self._hash(status["block_hash"]))
            return {"txid": txid, "vin": vin, "vout": vout}, inclusion
        left, right = (convert(base) for base in self.SERVICES)
        if left[0] != right[0]:
            raise NodeUnavailable("Bitcoin transaction sources disagree")
        tx = left[0]
        if left[1] is not None and left[1] == right[1]:
            height, block = left[1]
            tx.update(blockhash=block, confirmations=self._confirmations(height))
        return tx

    def _confirmations(self, height):
        return max(0, min(self._height(int(self._get(base, "/blocks/tip/height")))
                          for base in self.SERVICES) - height + 1)

    def __call__(self, method, params):
        def hashes(height):
            values = [self._hash(self._get(base, f"/block-height/{height}")) for base in self.SERVICES]
            if values[0] != values[1]:
                raise NodeUnavailable("Bitcoin block sources disagree")
            return values[0]
        try:
            if method == "getblockchaininfo" and params == []:
                if hashes(0) == self.MAINNET_GENESIS:
                    return {"chain": "main"}
            elif method == "getblockhash" and len(params) == 1:
                return hashes(self._height(params[0]))
            elif method == "getrawtransaction" and len(params) == 2 and params[1] is True:
                return self._transactions(self._hash(params[0]))
            elif method == "getblockheader" and len(params) == 2 and params[1] is True:
                block_hash = self._hash(params[0])
                blocks = [self._get(base, "/block/" + block_hash, as_json=True) for base in self.SERVICES]
                heights = [self._height(b["height"]) for b in blocks if b["id"] == block_hash]
                if len(heights) == 2 and heights[0] == heights[1]:
                    return {"hash": block_hash, "height": heights[0],
                            "confirmations": self._confirmations(heights[0])}
        except (KeyError, TypeError, ValueError, AttributeError):
            raise NodeUnavailable("Bitcoin sources could not verify the requested data") from None
        raise NodeUnavailable("Bitcoin verifier rejected the request")
