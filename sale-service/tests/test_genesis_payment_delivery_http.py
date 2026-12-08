from base64 import b64encode
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from hashlib import sha256
from http.client import HTTPConnection
from io import BytesIO
import json
from pathlib import Path
import secrets
import sqlite3
from tempfile import TemporaryDirectory
from threading import Thread
import unittest
from zipfile import ZipFile

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from delivery import MAGIC, _delivery_key, load_private_package
from direct_genesis import GenesisOrderBook, PRODUCT
from direct_genesis_http import loopback_server
from heritage_quotes import Rate
from ownership import history
from test_native_payment_receipts import fixture, checker

TERMS="c"*64
NOW=datetime(2026,12,8,14,30,tzinfo=timezone.utc)
RATES={"SOL": Decimal(200), "BTC": Decimal(100_000), "ETH": Decimal(2500)}


class PaymentAndDeliveryHTTPTests(unittest.TestCase):
    def check_purchase(self,currency):
        with TemporaryDirectory() as root:
            root=Path(root)
            template,txid,payload=fixture(currency)
            package_path=root/"asset.zip.aes"
            out=BytesIO()
            with ZipFile(out,"w") as archive:
                archive.writestr("Collector-Master.txt","Private test fixture only")
                archive.writestr("certificate.json",'{"product":"MOSUL-GENESIS-000001","mode":"test"}')
            original=out.getvalue();seed=b64encode(secrets.token_bytes(32)).decode()
            nonce=secrets.token_bytes(12)
            encrypted=MAGIC+nonce+AESGCM(_delivery_key(seed)).encrypt(nonce,original,PRODUCT.encode())
            expected_encrypted=sha256(encrypted).hexdigest();expected_package=sha256(original).hexdigest()
            package_path.write_bytes(encrypted)
            def load():
                return load_private_package(package_path,signing_seed_b64=seed,
                    expected_encrypted_sha256=expected_encrypted,expected_package_sha256=expected_package,
                    product_id=PRODUCT)
            orderbook=GenesisOrderBook(root/"orders.sqlite",recipients={currency:template.recipient},
                                      terms_sha256=TERMS,load_delivery=load,ready=lambda:True)
            current=[NOW]
            with loopback_server(orders=orderbook,
                                 authenticate=lambda h:"buyer_live_test_only_001" if h.headers.get("X-Test-Session")=="fixture" else None,
                                 rate_for=lambda c:Rate(c,RATES[c],NOW,"synthetic test rate"),
                                 rpc_for=lambda c:checker(payload) if c==currency else None,
                                 clock=lambda:current[0]) as srv:
                thread=Thread(target=srv.serve_forever,daemon=True);thread.start()
                try:
                    def request(method,path,obj=None,access=None,authenticated=True):
                        headers={"Origin":f"http://127.0.0.1:{srv.server_port}"}
                        if authenticated: headers["X-Test-Session"]="fixture"
                        if access: headers["Authorization"]="Bearer "+access
                        if obj is not None: headers["Content-Type"]="application/json"
                        c=HTTPConnection("127.0.0.1",srv.server_port,timeout=3)
                        try:
                            c.request(method,path,json.dumps(obj) if obj is not None else None,headers=headers)
                            r=c.getresponse()
                            data=r.read()
                            return r.status, json.loads(data) if r.getheader("Content-Type")=="application/json" else data
                        finally:
                            c.close()

                    self.assertEqual(request("GET","/status")[1]["public_payment"],False)
                    form={"currency":currency,"terms_sha256":TERMS}
                    self.assertEqual(request("POST","/orders",form,authenticated=False)[0],403)
                    status, invoice=request("POST","/orders",form);self.assertEqual(status,201)
                    self.assertEqual(invoice["reference_usd"],"100.00")
                    self.assertNotIn("regtest",invoice["network_label"])
                    self.assertEqual(request("POST","/orders",form)[0],409)
                    identifier=invoice["order_id"]; access=invoice["access"]; mark=invoice["invoice_marker"]
                    value=int(invoice["amount_minor"]); base="/orders/"+identifier
                    self.assertEqual(request("GET",base+"/download",access=access)[0],403)
                    self.assertEqual(request("POST",base+"/confirm",{"txid":txid,"first_seen":10},access)[0],400)
                    self.assertEqual(request("POST",base+"/confirm",{"txid":txid},access)[0],409)
                    if currency=="SOL":
                        sol=payload["getTransaction"]["transaction"]["message"]["instructions"]
                        sol[0]["parsed"]["info"]["lamports"]=value;sol[1]["parsed"]="heritage:"+mark
                    elif currency=="BTC":
                        btc=payload["getrawtransaction"]["vout"]
                        btc[0]["value"]=Decimal(value)/100_000_000;btc[1]["scriptPubKey"]["hex"]="6a20"+mark
                    else:
                        eth=payload["eth_getTransactionByHash"]
                        eth["value"]=hex(value);eth["input"]="0x"+mark
                    self.assertEqual(request("POST",base+"/confirm",{"txid":txid},"x"*43)[0],403)
                    current[0]=NOW+timedelta(seconds=301)
                    self.assertEqual(request("POST",base+"/observe",{"txid":txid},access)[0],409)
                    current[0]=NOW+timedelta(seconds=20)
                    status, observed=request("POST",base+"/observe",{"txid":txid},access)
                    self.assertEqual(status,200)
                    self.assertEqual(observed["status"],"observed_not_paid")
                    self.assertEqual(request("GET",base+"/download",access=access)[0],403)
                    current[0]=NOW+timedelta(seconds=340)
                    _, repeat=request("POST",base+"/observe",{"txid":txid},access)
                    self.assertEqual(repeat["first_seen"],observed["first_seen"])
                    if currency=="BTC":
                        payload["getblockheader"]["confirmations"]=5
                        self.assertEqual(request("POST",base+"/confirm",{"txid":txid},access)[0],409)
                        payload["getblockheader"]["confirmations"]=6
                    if currency=="ETH":
                        eth["value"]=hex(value-1)
                        self.assertEqual(request("POST",base+"/confirm",{"txid":txid},access)[0],409)
                        eth["value"]=hex(value)
                    if currency=="SOL":
                        sol[1]["parsed"]="wrong"
                        self.assertEqual(request("POST",base+"/confirm",{"txid":txid},access)[0],409)
                        sol[1]["parsed"]="heritage:"+mark
                    status,result=request("POST",base+"/confirm",{"txid":txid},access)
                    self.assertEqual(status,200);self.assertEqual(result["event"]["currency"],currency)
                    self.assertEqual(result["download"],base+"/download")
                    self.assertEqual(request("GET",base+"/download")[0],403)
                    self.assertEqual(request("GET",base+"/download",access=access),(200,original))
                    self.assertEqual(request("POST",base+"/confirm",{"txid":txid},access)[0],200)
                    with sqlite3.connect(orderbook.path) as db:
                        self.assertEqual(len(history(db,PRODUCT)),1)
                finally:
                    srv.shutdown();thread.join(timeout=4)

    def test_sol_finalized_to_verified_encrypted_zip(self):
        self.check_purchase("SOL")

    def test_btc_confirmed_to_verified_encrypted_zip(self):
        self.check_purchase("BTC")

    def test_eth_finalized_to_verified_encrypted_zip(self):
        self.check_purchase("ETH")
