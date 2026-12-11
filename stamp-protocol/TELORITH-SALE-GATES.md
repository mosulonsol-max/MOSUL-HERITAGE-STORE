# TELORITH issuance review and public sale gates

The owner approved a 0.014 SOL upper limit for issuance and retention of
metadata update authority by the verified project treasury. Both wallet
control proofs were verified privately. This does not approve a pool,
treasury distribution, public offer or marketing publication.

## Issuance review

The signing page generates a new mint signing key in the browser, then
requests a live Solana Mainnet simulation of the exact unsigned transaction.
It checks the fixed allocations, authorities, metadata and treasury debit.
A successful December 11 run observed 13,952,325 lamports, within the owner
ceiling. It then signed with the temporary mint key only. Phantom must
sign as the treasury. The page verifies both signatures and the reviewed
message and allows the signed transaction to be saved locally. It neither
broadcasts nor collects the signed transaction. The transaction expires
with its recent blockhash. It must be rebuilt and reviewed after expiration.

The browser module uses Solana Kit 8.6.0, SPL Token 0.18.0, System 0.16.0
and Wallet Standard App 1.1.1. The generated browser asset was bundled
with esbuild 0.28.2. The CreateV1 instruction payload and account order
were checked against the Metaplex SDK used for the earlier full preview.
The Metadata URI and logo refer to pinned commits.

## Public sale and liquidity

| Gate | Remaining action |
|---|---|
| Legal and trademark | Obtain written review covering the issuer, jurisdiction, Iraq and intended markets, offer and disclosures, payment methods, sanctions/KYC obligations where applicable, and trademark classes 9, 36 and 42. The Central Bank of Iraq circular addresses covered payment cards and electronic wallets. |
| Technical | Confirm finalized issuance, actual mint, total supply, both token-account owners and balances, metadata, and authorities from independent RPC evidence before publishing the official address. Complete independent review of the distribution and sale tooling. |
| Treasury | Approve how much of the 900,000 TLRTH allocation may fund liquidity or sale, what stays in reserve, custody of the pool position and withdrawal controls. Contributor and founder disclosures must match the real allocation. |
| Venue and capital | Confirm the chosen venue and pool type, quote asset, starting ratio, seed quantities and live fees. Obtain approval for exact assets and spend before creating a pool. Compare expected size and slippage, account rent and venue fees. |
| Buyer-facing release | Approve sale eligibility, terms, privacy, pricing and risks. Verify purchase and recovery paths, final funding flow, published mint and official links before enabling a purchase page. |

[Central Bank of Iraq circular](https://cbi.iq/news/print_news/2226) ·
[Liquidity and cost screen](TELORITH-LIQUIDITY-REVIEW.md) ·
[Raydium fee documentation](https://docs.raydium.io/reference/fee-comparison)

### Owner-directed live issuance

The current route prepares the approved capped transaction and lets the
owner explicitly sign and submit it through Phantom. The same-origin review
RPC accepts only bounded read and unsigned preflight requests. The server
has no transaction submission endpoint. The browser records an attempt
before requesting broadcast and requires inspection of an unclear result
before retrying. Submission is distinct from independently verified
finalization.
