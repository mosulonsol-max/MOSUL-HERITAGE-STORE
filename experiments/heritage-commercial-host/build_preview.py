"""Build an unindexed, non-selling Heritage preview; no deploy or secrets."""
import argparse
from pathlib import Path
import re
from urllib.parse import urlsplit

PAGES = ("index.html", "catalog.html", "checkout.html", "provenance.html")
PUBLIC = (*PAGES, "collections.json", "docs/TOKEN-VERIFICATION.md", "docs/WHITEPAPER.md",
          "docs/MOSUL-WALLET-PROOF-VERIFIED-2026-10-17.json")
OLD = "https://mosulonsol-max.github.io/MOSUL-HERITAGE-STORE/"
OPEN = '<section id="direct-order" hidden aria-label="Direct checkout">'
CLOSE = "</section></div></article></main>"
CHECKOUT_SCRIPT = '<script src="heritage-direct-checkout.js" defer></script>'
ROBOTS = '<meta name="robots" content="noindex, nofollow, noarchive">'
FORBIDDEN = ('heritage-direct-checkout.js', '/direct/orders', '/direct/terms',
             '/direct/readiness', 'id="direct-order"', 'id="direct-recovery-code"')


def root(value):
    url = urlsplit(value)
    if (url.scheme != "https" or not url.hostname
            or url.netloc != url.hostname or url.path not in {"", "/"}
            or url.query or url.fragment
            or not re.fullmatch(r"[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+", url.hostname)
            or url.hostname.endswith(".github.io")):
        raise ValueError("candidate must be a standalone HTTPS origin, not GitHub Pages")
    return f"https://{url.hostname}/"


def preview(source, output, candidate):
    new = root(candidate)
    if output.exists():
        raise FileExistsError("choose a new output directory")
    result = {}
    for name in PUBLIC:
        path = source / name
        if not path.is_file() or path.resolve() != path:
            raise ValueError(f"missing or linked public input: {name}")
        body = path.read_text(encoding="utf-8")
        if name == "checkout.html":
            before, rest = body.split(OPEN, 1)
            _, after = rest.split(CLOSE, 1)
            assert CHECKOUT_SCRIPT in after
            body = before + CLOSE.removeprefix("</section>") + after.replace(CHECKOUT_SCRIPT, "")
            body = body.replace(OLD + "checkout.html", new + "checkout.html")
            if any(marker in body for marker in FORBIDDEN):
                raise ValueError("staging checkout must not expose payment or recovery controls")
        if name in PAGES:
            body, n = re.subn(r'(<meta charset="utf-8"\s*/?>)', r'\1' + ROBOTS, body, count=1, flags=re.I)
            if n != 1:
                raise ValueError(f"missing charset marker: {name}")
        result[name] = body
    output.mkdir(parents=True)
    for name, body in result.items():
        path = output / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(body, encoding="utf-8")
    (output / "robots.txt").write_text("User-agent: *\nDisallow: /\n", encoding="utf-8")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--origin", required=True)
    cli.add_argument("--out", required=True, type=Path)
    args = cli.parse_args()
    try:
        preview(Path(__file__).resolve().parents[2], args.out.resolve(), args.origin)
    except (ValueError, OSError) as e:
        cli.error(str(e))
