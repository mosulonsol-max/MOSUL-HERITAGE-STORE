from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from build_preview import preview, root, PUBLIC, PAGES, FORBIDDEN

ROOT = Path(__file__).resolve().parents[2]


class BuildPreviewTests(unittest.TestCase):
    def test_only_public_preview_assets_and_no_checkout_controls(self):
        with TemporaryDirectory() as d:
            out = Path(d) / "output"
            preview(ROOT, out, "https://heritage-preview.example")
            found = sorted(p.relative_to(out).as_posix() for p in out.rglob("*") if p.is_file())
            self.assertEqual(found, sorted([*PUBLIC, "robots.txt"]))
            for name in PAGES:
                self.assertIn("noindex", (out/name).read_text())
            page = (out/"checkout.html").read_text()
            self.assertIn('id="seller-contact"',page)
            self.assertIn('href="https://heritage-preview.example/checkout.html"',page)
            self.assertIn('href="https://www.loc.gov/item/2019706978/"',page)
            self.assertFalse(any(word in page for word in FORBIDDEN))
            self.assertIn("Disallow: /",(out / "robots.txt").read_text())
            self.assertIn('id="direct-order"',(ROOT/"checkout.html").read_text())

    def test_reject_routes_that_are_not_new_https_origins(self):
        for host in ("http://example.com", "https://bad.github.io", "https://a.net/path",
                     "https://a.net#unsafe", "https://name@a.net", "https://a.net:8080"):
            with self.subTest(host=host), self.assertRaises(ValueError):
                root(host)

    def test_no_reuse_of_nonempty_publish_dir(self):
        with TemporaryDirectory() as d, self.assertRaises(FileExistsError):
            preview(ROOT,Path(d),"https://heritage-preview.example")
