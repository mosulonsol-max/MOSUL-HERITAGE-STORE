# TELORITH browser signing build

Use Node 24.15 or later in the 24.x series. From this directory:

```sh
npm ci --ignore-scripts
npm run build
git diff --exit-code -- ../../public/telorith/issuance-review.mjs
npm audit --package-lock-only --ignore-scripts
```

The build output is the existing browser asset served by the TELORITH
review page. A changed asset requires review before publication.
[Build and audit evidence](../../evidence/telorith-signing-build.json)
links the lockfile and output digests. The
[SBOM](../../evidence/telorith-signing.sbom.cdx.json) includes the
platform-specific dependencies in the lockfile. The read-only proof
checks build integrity without connecting a wallet.
