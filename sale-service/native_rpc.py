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
