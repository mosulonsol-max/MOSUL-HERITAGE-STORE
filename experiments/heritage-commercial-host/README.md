# Stage the commercial Heritage frontend separately

GitHub Pages' usage limits exclude free e-commerce hosting. Leave the old
catalog as a non-selling preview; do not expose live buying or checkouts
there, even if the API runs on a different host.

This directory builds a stand-alone, unindexed preview with a public-file
allowlist. It omits the purchase/recovery form, payment JavaScript, terms API
link, actual keys and originals. It is a build candidate, not a production
deployment. It does not change the existing site, backend, or QSTAMP project.

```sh
python -m unittest discover -s experiments/heritage-commercial-host -v
python experiments/heritage-commercial-host/build_preview.py \
  --origin https://your-preview-origin.example --out /tmp/heritage-preview
```

Render Static Sites is a candidate subject to workspace scope, bandwidth,
commercial terms and billing. On Render use that build command with an
unused publish directory under the checkout, and expose only its output.
No analytics, automatic redirects, terms endpoint, or payment webhooks in
this preview. It is not access-controlled merely because it is unindexed.

## Before replacing the public purchase link

1. Reserve the final HTTPS storefront origin and verify its DNS/TLS,
   catalog and watermarked image availability; use a separate preview
   address for tests. Update canonical, share previews and sitemap on the
   final release. Confirm Arabic and English mobile navigation.
2. Configure and test the exact final origin in the backend CORS layer and
   buyer endpoints. The current Ed25519 seller envelope also binds the old
   full Pages URL. Freeze the **final URL and exact terms** before asking
   Ahmed for one new signature. Preserve the former approval as an audit
   record, not authority for the new site. Do not change receiving wallets
   or the approved Genesis price as part of a hosting migration.
3. Verify one shared reservation and ownership record across any direct
   payment and QSTAMP channels. Exercise outstanding/late payment, duplicate
   callbacks, restart and paid-download recovery. Test receipt of the exact
   net assets in the approved wallets and delivery of the original asset.
   Release SOL/BTC/ETH together only after the live evidence exists.
4. After the final frontend is approved, consider opt-in aggregate analytics
   on public browse pages only. No checkout, wallet, trust challenges,
   ownership identities, or download URLs in telemetry. Start reporting
   only after the first verified data; a new counter is not historical data.

References: https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits
and https://render.com/docs/static-sites.
