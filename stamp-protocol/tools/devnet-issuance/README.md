# QSTAMP Devnet issuance rehearsal

Use a dedicated Devnet test payer and mint keypair. This tool pins the
network genesis to Solana Devnet and refuses to run on another network.
It never requests a wallet recovery phrase. Keep keypair files out of
the repository and use test-only keys with no production funds.

Install the pinned dependencies with `npm ci`. Run `npm test` to execute
the distribution against local SPL programs via Bankrun. Use
`node devnet.mjs simulate PAYER_FILE MINT_FILE FOUNDER_ADDRESS TREASURY_ADDRESS`
for an RPC preflight, and replace `simulate` with `issue` to submit
to the public Devnet. The payer must have Devnet SOL for fees and account
rent. Use the same test mint keypair if the result of a submission is
uncertain. The script checks the existing mint before submitting.

One transaction creates the mint and both token accounts, allocates
100,000 units to the founder and 900,000 to the treasury, then revokes
mint authority. It checks the finalized account data after submission.
This rehearsal uses the original SPL Token Program and does not attach
wallet-display metadata.

The generated classic SPL Token client supplies instruction builders and
account codecs. The retained web3.js transport pins Jayson 5.1.0 for this
tool. Run `npm audit --package-lock-only --ignore-scripts` for the isolated
lockfile; a nonzero exit or unusable registry result leaves the audit open.
See the [remediation evidence](../../evidence/devnet-sdk-remediation.json).
This tool remains isolated from the hosted dashboard and production release.
