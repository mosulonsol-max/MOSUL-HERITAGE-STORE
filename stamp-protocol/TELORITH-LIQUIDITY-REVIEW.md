# TELORITH launch-cost and liquidity screen — 2026-12-11

Read-only Solana RPC returned mainnet genesis and minimum rent-exempt
balances of **540,750 lamports** for an 82-byte mint and **754,475 lamports**
per 165-byte token account. The three rent deposits total 2,049,700
lamports. At the documented 5,000-lamport base fee per signature, two
signatures would add 10,000 lamports. The illustrative floor is therefore
**0.0020597 SOL** for that account layout. This excludes metadata, priority
fees, retries, any extra accounts, pool creation and liquidity. An exact
fee requires the final serialized message, a current blockhash and
`getFeeForMessage`.

[Solana fees](https://solana.com/docs/core/fees) ·
[Solana getFeeForMessage](https://solana.com/docs/rpc/http/getfeeformessage)

[Raydium's fee comparison](https://docs.raydium.io/reference/fee-comparison)
describes CPMM creation and CLMM rent separately. The published CPMM creation
fee is 0.15 SOL before account rent and fees. A CLMM has a different position
and range-management model. Compare live quotes and operating complexity
before selecting a venue. For a simple constant-product TLRTH/USDC pool,
1 USDC per TLRTH at initialization requires matching quantities valued at
that ratio, excluding costs. A 100, 1,000 or 10,000 USDC deposit would
therefore pair with 100, 1,000 or 10,000 TLRTH respectively. These are
capital scenarios, not authorized reserves, expected demand or exact prices.
Deeper liquidity reduces price impact for a given trade but ties up capital.

[Central Bank of Iraq circular](https://cbi.iq/news/print_news/2226) and its
[payment-service rules](https://cbi.iq/static/uploads/up/file-174600330029591.pdf#page=19)
require local legal review of the proposed funding and public sale route.
No liquidity allocation, purchase, sale or pool transaction is authorized
by this document.
