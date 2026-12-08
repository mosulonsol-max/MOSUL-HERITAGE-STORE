import base64
from hashlib import sha256
from io import BytesIO
import json
import secrets
from zipfile import ZipFile
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
import test_readiness
import unittest

from delivery import MAGIC, _delivery_key
from direct_delivery_candidate import probe, PACKAGE, extract, fetch_encrypted


class DirectCandidateTest(unittest.TestCase):
    def setUp(self):
        f=test_readiness.ReadinessTests()
        f.setUp()
        self.addCleanup(f.tearDown)
        self.root=f.root
        self.key=base64.b64encode(bytes(range(32))).decode()
        product=json.loads(f.product.read_text())
        lot="MOSUL-GENESIS-000001"
        product.update(id=lot,sale_type="fixed_price_direct",price_usd="100.00",activation_status="staged_not_live")
        assets=f.valid_assets
        assets["product_id"]=lot
        with ZipFile(f.package) as z:
            files={i:z.read(i) for i in z.namelist()}
        cert=json.loads(files["certificate.json"])
        cert["product_id"]=lot
        files["certificate.json"]=json.dumps(cert).encode()
        names=["MOSUL-GENESIS-000001-Collector-Master.png","certificate.json","LICENSE.txt"]
        files["SHA256SUMS"]="".join(f"{sha256(files[k]).hexdigest()}  {k}\n" for k in names).encode()
        output=BytesIO()
        with ZipFile(output,"w") as z:
            for n, data in files.items(): z.writestr(n,data)
        payload=output.getvalue()
        nonce=secrets.token_bytes(12)
        self.encrypted=MAGIC+nonce+AESGCM(_delivery_key(self.key)).encrypt(nonce,payload,lot.encode())
        assets["delivery_package"].update(sha256=sha256(payload).hexdigest(),encrypted_artifact_sha256=sha256(self.encrypted).hexdigest())
        self.product=json.dumps(product).encode()
        self.assets=json.dumps(assets).encode()
        (self.root/"direct-product.json").write_bytes(self.product)
        (self.root/"direct-assets.json").write_bytes(self.assets)
        wrap=BytesIO()
        with ZipFile(wrap,"w") as z:
            z.writestr(PACKAGE,self.encrypted);z.writestr("direct-product.json",self.product);z.writestr("direct-assets.json",self.assets)
        self.envelope=wrap.getvalue()
        self.target=self.root/"private"/"genesis.aes"

    def test_live_probe_restores_only_ciphertext_and_never_enables_orders(self):
        report=probe(products=self.root,key=self.key,target=self.target,url="fixture",fetch=lambda _:self.envelope)
        self.assertEqual(self.target.read_bytes(),self.encrypted)
        self.assertEqual(report["delivery_probe"],"verified")
        self.assertFalse(report["orders_enabled"]);self.assertFalse(report["payment_enabled"])
        self.assertEqual(probe(products=self.root,key=self.key,target=self.target)["delivery_probe"],"verified")

    def test_mismatched_metadata_and_bad_key_fail_closed(self):
        with self.assertRaisesRegex(ValueError,"metadata"):
            extract(self.envelope,b"wrong",self.assets)
        self.target.parent.mkdir(parents=True)
        self.target.write_bytes(self.encrypted)
        wrong=base64.b64encode(bytes(reversed(range(32)))).decode()
        self.assertEqual(probe(products=self.root,key=wrong,target=self.target)["delivery_probe"],"failed")

    def test_non_artifact_url_never_allowed(self):
        for url in ("http://test.oaiusercontent.com","https://oaiusercontent.com.example","https://u:p@test.oaiusercontent.com"):
            with self.assertRaises(ValueError): fetch_encrypted(url)
