# English drafts for review

## X

Can payment-routing advice increase a buyer’s cost? QSTAMP’s sandbox policy now checks every suggested route against the cheapest eligible classical option and rejects stale or ambiguous quotes. See the reproducible local regression results. No live swap savings or quantum advantage claimed.

## OKX Orbit

QSTAMP Devnet update: payment advice now respects the approved input cap, merchant destination and exact net terms. If advice is more expensive, stale or ambiguous, the local policy falls back to an eligible classical route. The regression tests and lab snapshot are open for review.

## Binance Square

What happens when payment-routing advice is wrong or late? We tested QSTAMP’s sandbox decision layer against invalid quotes, timeouts and changed inputs. The route selector stays within invoice limits and uses the cheapest eligible classical input. This is a software test, not a live trading result.

Evidence for all drafts: [lab report](COMPETITIVE-BENCHMARKS.json) and
[routing regression tests](test/checkout-release.test.mjs). No publication has been initiated.
