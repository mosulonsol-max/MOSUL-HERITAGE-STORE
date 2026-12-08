import base64
import hashlib
import json
import secrets
import unittest
from types import SimpleNamespace
from unittest.mock import patch

import server
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from delivery import MAGIC, _delivery_key
import test_readiness


class ParkedDeliveryProbeTests(unittest.TestCase):
    def check_case(self, variant):
        fixture = test_readiness.ReadinessTests()
        fixture.setUp()
        self.addCleanup(fixture.tearDown)
        canonical = fixture.package.read_bytes()
        raw = b"not a ZIP" if variant == "corrupt_zip" else canonical
        seed = base64.b64encode(secrets.token_bytes(32)).decode()
        nonce = secrets.token_bytes(12)
        product = "LOT-1"
        encrypted = MAGIC + nonce + AESGCM(_delivery_key(seed)).encrypt(nonce, raw, product.encode())
        on_disk = fixture.root / "private.zip.aes"
        on_disk.write_bytes(encrypted)
        fixture.valid_assets["delivery_package"] = {
            "sha256": hashlib.sha256(raw).hexdigest(),
            "encrypted_artifact_sha256": "f"*64 if variant=="wrong_hash" else hashlib.sha256(encrypted).hexdigest(),
        }
        fixture.assets.write_text(json.dumps(fixture.valid_assets))
        if variant=="wrong_key":
            seed=base64.b64encode(secrets.token_bytes(32)).decode()
        with patch.multiple(server, PRODUCT_PATH=fixture.product, ASSET_MANIFEST_PATH=fixture.assets,
              DELIVERY_ENCRYPTED_PACKAGE=on_disk, ARTWORK_SIGNING_KEY_B64=seed,
              DB_PATH=fixture.root/"sales.sqlite3", PRODUCT=SimpleNamespace(id=product),
              SALES_ENABLED=False, PARKED_READINESS=None, DELIVERY_PACKAGE_BYTES=b""):
            with patch.object(server,"seller_signature_valid",return_value=False), \
                 patch.dict(server.os.environ,{"SALES_ENABLED":"0"}):
                server.validate_startup()
            result=server.PARKED_READINESS
            self.assertIsNotNone(result)
            self.assertEqual(result["delivery_probe"],"verified" if variant=="good" else "failed")
            self.assertEqual("delivery_package" not in result["blockers"],variant=="good")
            self.assertFalse(result["payment_enabled"])
            self.assertEqual(server.DELIVERY_PACKAGE_BYTES,b"")
            self.assertNotIn("private master",json.dumps(result))

    def test_valid_encrypted_delivery_is_verified_without_sales(self):
        self.check_case("good")

    def test_wrong_key_or_hash_or_corrupt_zip_remain_closed(self):
        for variant in ("wrong_key","wrong_hash","corrupt_zip"):
            with self.subTest(variant=variant):
                self.check_case(variant)

    def test_parked_restore_uses_only_default_persistent_path_and_pinned_installer(self):
        standard=server.Path("/app/data/private/MOSUL-GENESIS-000001-package.zip.aes")
        good={"gates":[{"name":"delivery_package","passed":True}],"payment_enabled":False}
        with patch.object(server,"DELIVERY_ENCRYPTED_PACKAGE",standard), \
             patch.object(server,"ARTWORK_SIGNING_KEY_B64","configured"), \
             patch.object(server.Path,"is_file",return_value=False), \
             patch.object(server,"install_artifact") as restore, \
             patch.object(server,"load_configured_delivery",return_value=b"fixture"), \
             patch.object(server,"readiness_snapshot",return_value=good):
            self.assertEqual(server.parked_readiness()["delivery_probe"],"verified")
            restore.assert_called_once_with(destination=standard,
                manifest_path=server.ASSET_MANIFEST_PATH,timeout=12, overwrite=False)

    def test_parked_restore_does_not_install_to_other_paths_or_without_key(self):
        for path,key in (("/other/file","configured"),("/app/data/private/MOSUL-GENESIS-000001-package.zip.aes","")):
            with patch.object(server,"DELIVERY_ENCRYPTED_PACKAGE",server.Path(path)), \
                 patch.object(server,"ARTWORK_SIGNING_KEY_B64",key), \
                 patch.object(server.Path,"is_file",return_value=False), \
                 patch.object(server,"install_artifact") as restore:
                self.assertEqual(server.parked_readiness()["delivery_probe"],"not_configured")
                restore.assert_not_called()
