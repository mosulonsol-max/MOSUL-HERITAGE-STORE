"""Verify the new fixed-price Genesis encrypted package on the live host.
This module does not activate payments, place orders or expose digital files.
"""
from hashlib import sha256
from io import BytesIO
import json
import os
from pathlib import Path
import tempfile
from urllib.parse import urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, Request
from zipfile import ZipFile, BadZipFile

from delivery import MAGIC, load_private_package
from readiness import _delivery_matches_product

PACKAGE = "MOSUL-GENESIS-000001-direct-package.zip.aes"
EXPECTED = {PACKAGE, "direct-assets.json", "direct-product.json"}
LIMIT = 4_000_000
PATH = Path("/app/data/private/Heritage-Genesis-direct-20261208.zip.aes")


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):
        return None


def fetch_encrypted(url):
    route=urlsplit(url)
    if (route.scheme!="https" or route.hostname is None or not route.hostname.endswith(".oaiusercontent.com")
            or route.username or route.password or route.fragment or route.port not in (None,443)):
        raise ValueError("invalid private artifact source")
    with build_opener(NoRedirect()).open(Request(url,headers={"Accept":"application/zip"}),timeout=15) as response:
        envelope=response.read(LIMIT+1)
    if not envelope or len(envelope)>LIMIT:
        raise ValueError("artifact exceeds the allowed size")
    return envelope


def extract(envelope,product_bytes,assets_bytes):
    with ZipFile(BytesIO(envelope)) as archive:
        if len(archive.infolist())!=3 or set(archive.namelist())!=EXPECTED:
            raise ValueError("wrong direct artifact file set")
        if any(i.file_size<1 or i.file_size>LIMIT for i in archive.infolist()):
            raise ValueError("unexpected artifact member size")
        if archive.read("direct-product.json")!=product_bytes or archive.read("direct-assets.json")!=assets_bytes:
            raise ValueError("direct artifact metadata differs from deployment")
        payload=archive.read(PACKAGE)
        manifest=json.loads(assets_bytes)["delivery_package"]
        if not payload.startswith(MAGIC) or sha256(payload).hexdigest()!=manifest["encrypted_artifact_sha256"]:
            raise ValueError("unexpected encrypted artifact contents")
        return payload


def write_once(target,payload):
    target.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.NamedTemporaryFile(prefix=".direct-",dir=target.parent,delete=False) as f:
        temporary=Path(f.name)
        try:
            f.write(payload)
            f.flush()
            os.fsync(f.fileno())
            try:
                os.link(temporary,target)
            except FileExistsError:
                pass
        finally:
            temporary.unlink(missing_ok=True)


def probe(*, products, key, target=PATH, url=None, fetch=fetch_encrypted):
    report={"product_id":"MOSUL-GENESIS-000001","price_usd":"100.00",
            "delivery_probe":"not_configured","payment_enabled":False,"orders_enabled":False}
    try:
        if not key or not (target.is_file() or url):
            return report
        prod=(products/"direct-product.json").read_bytes()
        assets=(products/"direct-assets.json").read_bytes()
        p,a=json.loads(prod),json.loads(assets)
        if not (p["id"]==report["product_id"] and p["price_usd"]==report["price_usd"]
                and p["sale_type"]=="fixed_price_direct" and p["terms_sha256"]==a["terms_sha256"]
                and a["product_id"]==p["id"] and p["activation_status"]=="staged_not_live"):
            raise ValueError("wrong direct sale metadata")
        if not target.is_file():
            write_once(target,extract(fetch(url),prod,assets))
        m=a["delivery_package"]
        payload=load_private_package(target,signing_seed_b64=key,
                     expected_encrypted_sha256=m["encrypted_artifact_sha256"],
                     expected_package_sha256=m["sha256"],product_id=p["id"])
        if not _delivery_matches_product(payload,p,a):
            raise ValueError("terms and delivery package mismatch")
        report["delivery_probe"]="verified"
    except (OSError,ValueError,TypeError,KeyError,RuntimeError,BadZipFile):
        report["delivery_probe"]="failed"
    return report
