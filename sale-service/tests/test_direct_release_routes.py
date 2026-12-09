from http.client import HTTPConnection
from threading import Thread
from http.server import ThreadingHTTPServer
from unittest.mock import patch
from pathlib import Path
from tempfile import TemporaryDirectory
import json, unittest
import server
from direct_routes import load_runtime,ORIGIN,Runtime
from direct_genesis import GenesisOrderBook
from datetime import datetime, timezone
from decimal import Decimal
from heritage_quotes import Rate
from test_native_payment_receipts import fixture, checker
from test_direct_genesis import package, TERMS


class DirectReleaseTests(unittest.TestCase):
    def test_cannot_enable_from_delivery_success_or_an_environment_flag_alone(self):
        for env,report,wanted in [
            ({},{"delivery_probe":"verified"},"orders_switch_off"),
            ({"DIRECT_ORDERS_ENABLED":"1"},{"delivery_probe":"failed"},"direct_delivery_unverified"),
            ({"DIRECT_ORDERS_ENABLED":"1"},{"delivery_probe":"verified"},"live_checkout_test_or_disclosure_not_approved"),
        ]:
            products=Path(server.ROOT)/"products"
            runtime,blockers=load_runtime(env,products,"unused.sqlite",report)
            self.assertIsNone(runtime);self.assertIn(wanted,blockers)

    def test_production_handler_orders_closed_without_runtime(self):
        with patch.object(server,"DIRECT_RUNTIME",None):
            self.http_test(lambda call: self.assertEqual(call("POST","/direct/orders",{"currency":"SOL","terms_sha256":TERMS})[0],503))

    def http_test(self,exercise):
        with ThreadingHTTPServer(("127.0.0.1",0),server.Handler) as http:
            t=Thread(target=http.serve_forever,daemon=True);t.start()
            try:
                def call(method,path,value=None,token=None,origin=ORIGIN):
                    c=HTTPConnection("127.0.0.1",http.server_port,timeout=3)
                    headers={"Origin":origin,"Content-Type":"application/json"}
                    if token: headers["Authorization"]="Bearer "+token
                    try:
                        c.request(method,path,json.dumps(value) if value else None,headers)
                        r=c.getresponse();raw=r.read()
                        self.assertEqual(r.getheader("Access-Control-Allow-Origin"),ORIGIN)
                        return r.status,(json.loads(raw) if r.getheader("Content-Type")=="application/json" else raw)
                    finally:
                        c.close()
                exercise(call)
            finally:
                http.shutdown();t.join(timeout=4)

    def test_production_http_wiring_quote_observation_finality_and_download(self):
        with TemporaryDirectory() as d:
            ep,tx,payload=fixture("ETH")
            now=datetime(2026,12,8,15,0,tzinfo=timezone.utc)
            sample=package("local fixture only")
            book=GenesisOrderBook(Path(d)/"test.sqlite",recipients={"ETH":ep.recipient},
                terms_sha256=TERMS,load_delivery=lambda:sample,ready=lambda:True)
            runtime=Runtime(book,{"ETH":checker(payload)},b"terms fixture",TERMS)
            def exercise(call):
                self.assertEqual(call("POST","/direct/orders",{"currency":"ETH","terms_sha256":TERMS},origin="https://invalid.test")[0],403)
                code,q=call("POST","/direct/orders",{"currency":"ETH","terms_sha256":TERMS})
                self.assertEqual(code,201);self.assertEqual(q["reference_usd"],"100.00")
                base="/direct/orders/"+q["order_id"];token=q["access"]
                self.assertEqual(call("GET",base+"/receipt",token=token)[0],403)
                self.assertEqual(call("GET",base+"/download",token=token)[0],403)
                self.assertEqual(call("POST",base+"/confirm",{"txid":tx},token=token)[0],409)
                payload["eth_getTransactionByHash"].update(input="0x"+q["invoice_marker"],value=hex(int(q["amount_minor"])))
                self.assertEqual(call("POST",base+"/observe",{"txid":tx},token=token)[1]["status"],"observed_not_paid")
                self.assertEqual(call("GET",base+"/download",token=token)[0],403)
                self.assertEqual(call("POST",base+"/confirm",{"txid":tx},token=token)[1]["status"],"verified")
                self.assertEqual(call("GET",base+"/download",token=token),(200,sample))
                self.assertEqual(call("GET",base+"/download",token="x"*43)[0],403)
                self.assertEqual(call("GET",base+"/receipt",token="x"*43)[0],403)
                self.assertEqual(call("GET",base+"/receipt",token=token,origin="https://invalid.test")[0],403)
                # Use a fresh runtime and database connection, as following restart.
                reopened=GenesisOrderBook(Path(d)/"test.sqlite",recipients={"ETH":ep.recipient},
                    terms_sha256=TERMS,load_delivery=lambda:sample,ready=lambda:True)
                with patch.object(server,"DIRECT_RUNTIME",Runtime(reopened,{},b"terms fixture",TERMS)):
                    status,receipt=call("GET",base+"/receipt",token=token)
                    self.assertEqual(status,200)
                    self.assertEqual(receipt,{"status":"verified","product":"MOSUL-GENESIS-000001",
                        "order_id":q["order_id"],"asset":"ETH","amount":q["amount"],
                        "reference_usd":"100.00","settled_at":"2026-12-08T15:00:00.000000+00:00"})
                    self.assertEqual(call("GET",base+"/download",token=token),(200,sample))

            with patch.object(server,"DIRECT_RUNTIME",runtime),patch("direct_routes.now_utc",return_value=now), \
                 patch("direct_genesis.now_utc",return_value=now),patch("direct_routes.exchange_rate",return_value=Rate("ETH",Decimal("2500"),now,"fixture")):
                # observe's default captures its own clock; the HTTP route passes the server clock.
                self.http_test(exercise)
