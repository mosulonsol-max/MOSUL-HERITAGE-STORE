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
