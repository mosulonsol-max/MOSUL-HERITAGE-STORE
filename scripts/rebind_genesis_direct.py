"""Rebind the existing authenticated Genesis master to the signed direct-sale terms.
No plaintext paths or publishing side effects; only encrypted output and metadata.
"""
import copy
import io
import json
import os
from pathlib import Path
import sys
import zipfile
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT/"sale-service"), str(ROOT/"ai-engine")]
from delivery import MAGIC, _delivery_key, load_private_package
from readiness import _delivery_matches_product
from mosul_ai.provenance import sign_record, verify_record
from package_auction_product import digest, deterministic_zip

ASSET = "MOSUL-GENESIS-000001"
VERSION = "HERITAGE-GENESIS-DIRECT-2026-12-08"
TERMS = "3c4e37e70a949c7d57fde1c3748ec5a446b74176128b3a03f0f40bb789664f4a"
ROUTING = "3d70d9e6d120e69287d3a6a5a1edee935dadf8b03a39dfec36789ba4a4a70b73"
MASTER = ASSET+"-Collector-Master.png"
NAMES = (MASTER,"certificate.json","LICENSE.txt")


def rebind(*, old_package, old_product, old_assets, key, output):
    if old_product["id"] != ASSET or old_assets["product_id"] != ASSET:
        raise ValueError("mismatched product identity")
    if not _delivery_matches_product(old_package,old_product,old_assets):
        raise ValueError("existing ZIP provenance does not match the source manifest")
    with zipfile.ZipFile(io.BytesIO(old_package)) as z:
        content={name:z.read(name) for name in NAMES}
    cert=json.loads(content["certificate.json"])
    if not verify_record(cert):
        raise ValueError("existing certificate signature did not verify")
    previous=cert.pop("provenance_signature")
    cert.update(terms_sha256=TERMS,terms_version=VERSION,sale_type="fixed_price_direct",
                price_usd="100.00",routing_sha256=ROUTING)
    cert["provenance_signature"]=sign_record(cert,key)
    if previous["public_key_b64"] != cert["provenance_signature"]["public_key_b64"] or not verify_record(cert):
        raise ValueError("certificate signing authority changed")
    content["certificate.json"]=(json.dumps(cert,ensure_ascii=False,indent=2)+"\n").encode()
    content["LICENSE.txt"]=("Heritage — Collector package\n\n"
        "Rights are governed by the exact direct-sale terms identified in certificate.json.\n"
        "The archival source remains subject to its cited Library of Congress rights record.\n").encode()
    content["SHA256SUMS"]="".join(f"{digest(content[name])}  {name}\n" for name in NAMES).encode()
    new_package=deterministic_zip(content)
    nonce=os.urandom(12)
    encrypted=MAGIC+nonce+AESGCM(_delivery_key(key)).encrypt(nonce,new_package,ASSET.encode())
    new_product={k:old_product[k] for k in ("id","title","category","edition")}
    new_product.update(sale_type="fixed_price_direct",price_usd="100.00",terms_version=VERSION,
                       terms_sha256=TERMS,routing_sha256=ROUTING,
                       payment_assets=["SOL","BTC","ETH"],activation_status="staged_not_live")
    new_assets=copy.deepcopy(old_assets)
    new_assets.update(terms_version=VERSION,terms_sha256=TERMS)
    new_assets["delivery_package"].update(sha256=digest(new_package),encrypted_artifact_sha256=digest(encrypted))
    if digest(content[MASTER]) != old_assets["collector_master"]["sha256"]:
        raise ValueError("original artwork digest changed")
    if not _delivery_matches_product(new_package,new_product,new_assets):
        raise ValueError("new delivery package failed exact terms verification")
    output.mkdir(mode=0o700,parents=True,exist_ok=False)
    bundle=output/(ASSET+"-direct-package.zip.aes")
    bundle.write_bytes(encrypted)
    (output/"direct-product.json").write_text(json.dumps(new_product,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    (output/"direct-assets.json").write_text(json.dumps(new_assets,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    assert load_private_package(bundle,signing_seed_b64=key,expected_encrypted_sha256=digest(encrypted),
                                expected_package_sha256=digest(new_package),product_id=ASSET)==new_package
    return {"terms_version":VERSION,"terms_sha256":TERMS,"master_sha256":digest(content[MASTER]),
            "encrypted_sha256":digest(encrypted),"verified":True,"public_payment":False}


def main():
    key=os.environ["ARTWORK_SIGNING_KEY_B64"]
    source=ROOT/"sale-service"/"products"
    product=json.loads((source/(ASSET+".json")).read_text())
    assets=json.loads((source/(ASSET+".assets.json")).read_text())
    manifest=assets["delivery_package"]
    old=load_private_package(Path(sys.argv[1]),signing_seed_b64=key,
        expected_encrypted_sha256=manifest["encrypted_artifact_sha256"],
        expected_package_sha256=manifest["sha256"],product_id=ASSET)
    print(json.dumps(rebind(old_package=old,old_product=product,old_assets=assets,key=key,
                            output=Path(sys.argv[2]))))


if __name__ == "__main__":
    main()
