from decimal import Decimal
import json
import unittest
from native_rpc import NativeReadRPC,NodeUnavailable,NoRedirect


class MockNode:
    def __init__(self,answer=None):
        self.answer=answer
        self.requests=[]

    def open(self,request,timeout):
        self.requests.append(request)
        req=json.loads(request.data)
        self.raw=("{\"id\":"+json.dumps(req["id"])+',\"result\":{\"value\":0.00000001}}').encode()
        if self.answer is not None: self.raw=self.answer
        return self

    status=200
    def __enter__(self): return self
    def __exit__(self,*args): return None
    def read(self,limit): return self.raw[:limit]


class TransportTests(unittest.TestCase):
    def test_exact_satoshis_and_response_binding(self):
        node=MockNode()
        transport=NativeReadRPC("BTC","https://node.example/test",opener=node)
        value=transport("getrawtransaction",["a"*64,True])["value"]
        self.assertEqual(value,Decimal("0.00000001"))
        self.assertIsInstance(value,Decimal)
        req=json.loads(node.requests[0].data)
        self.assertEqual(req["method"],"getrawtransaction")

    def test_unsafe_methods_and_configuration_rejected(self):
        node=MockNode()
        transport=NativeReadRPC("ETH","https://node.example",opener=node)
        with self.assertRaisesRegex(ValueError,"not allowed"):
            transport("eth_sendRawTransaction",[])
        with self.assertRaisesRegex(ValueError,"not allowed"):
            transport("getblockchaininfo",[])
        self.assertEqual(node.requests,[])
        for route in ("http://node.example","https://x:y@node.example","https://node.example/#fragment"):
            with self.assertRaises(ValueError): NativeReadRPC("BTC",route)

    def test_mismatched_response_and_redirect_fail_closed(self):
        bad=MockNode(b'{"id":"not-issued","result":"0x1"}')
        with self.assertRaises(NodeUnavailable):
            NativeReadRPC("ETH","https://node.example",opener=bad)("eth_chainId",[])
        self.assertIsNone(NoRedirect().redirect_request(None,None,302,"",{},"https://example.test"))


class EsploraTests(unittest.TestCase):
    def setUp(self):
        from native_rpc import BitcoinEsplora
        self.node = BitcoinEsplora()
        self.block = "c" * 64
        self.txid = "a" * 64
        self.calls = []
        self.disagree = False
        self.orphan = False
        self.mempool = False

        def get(base, path, *, as_json=False):
            self.calls.append((base, path))
            secondary = base == self.node.SERVICES[1]
            if path == "/block-height/0":
                return self.node.MAINNET_GENESIS
            if path == "/blocks/tip/height":
                return "806" if secondary else "807"
            if path == "/block-height/800":
                return "b"*64 if secondary and self.orphan else self.block
            if path == "/block/" + self.block:
                return {"id": self.block, "height": 800}
            if path == "/tx/" + self.txid:
                return {"txid": self.txid,"vin":[{"is_coinbase": False}],
                        "vout":[{"value": 2 if secondary and self.disagree else 1,
                                 "scriptpubkey":"5120"+"b"*64, "scriptpubkey_address":"recipient"}],
                        "status":{"confirmed":not (secondary and self.mempool),
                                  "block_hash":self.block,"block_height":800}}
            raise AssertionError(path)

        self.node._get = get

    def test_live_shaped_responses_use_two_sources_and_exact_amounts(self):
        self.assertEqual(self.node("getblockchaininfo", []), {"chain": "main"})
        tx = self.node("getrawtransaction", [self.txid, True])
        self.assertEqual(tx["vout"][0]["value"], Decimal("0.00000001"))
        self.assertEqual(tx["confirmations"], 7)
        self.assertEqual(self.node("getblockheader", [self.block, True])["confirmations"], 7)
        self.assertEqual(self.node("getblockhash", [800]), self.block)
        self.assertCountEqual({base for base, _ in self.calls}, self.node.SERVICES)

    def test_disagreement_and_orphan_fail_closed(self):
        self.disagree = self.orphan = True
        with self.assertRaises(NodeUnavailable):
            self.node("getrawtransaction", [self.txid, True])
        with self.assertRaises(NodeUnavailable):
            self.node("getblockhash", [800])

    def test_one_pending_source_does_not_claim_finality(self):
        self.mempool = True
        self.assertNotIn("confirmations", self.node("getrawtransaction", [self.txid, True]))

    def test_refuses_arbitrary_paths_and_writes(self):
        for method, args in (("getrawtransaction", ["../admin", True]), ("sendrawtransaction", ["00"])):
            with self.assertRaises(NodeUnavailable):
                self.node(method, args)
        self.assertEqual(self.calls, [])
