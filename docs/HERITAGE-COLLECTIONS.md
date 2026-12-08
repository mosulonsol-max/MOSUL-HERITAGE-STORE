# Heritage collections

Add a bilingual entry to the root `collections.json` registry for each distinct
place, period, or theme. Use a permanent lower-case ID. Its route is
`catalog.html?collection=ID`; add `&lang=ar` for Arabic.

The hourly preview pipeline rotates over enabled groups, or accepts a configured
`ARTWORK_COLLECTION` ID. Every new preview carries a collection ID in its signed
record when signing is available. Colab bundles can supply a known
`collection_id`; older records and bundles continue to display in Mosul without
rewriting existing signed records. Existing artwork IDs, images and ownership URLs
are preserved. New collections do not appear to have art until preview files exist.

The public catalogue is still preview-only; this grouping does not enable seller
onboarding, checkout, NFT minting, or an ownership ledger. Retaining previews
makes links stable; monitor repository and Pages artifact growth before increasing
the generation cadence.
