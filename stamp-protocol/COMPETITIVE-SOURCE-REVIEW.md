# Review of changed source fingerprints

The recorded direct Git lab identified five changes: Stripe stablecoin
payments, Stellar SEP-24, Fetch.ai developer documentation, OpenZeppelin
Contracts and Visa Direct. The snapshot retained hashes and URLs. It contains
no previous source body for a content diff. The changes are therefore
unclassified. No new capability, issue or development target is inferred
from the five hashes.

[Observed source evidence](evidence/pinned-checkout-direct-lab.json)

## Source availability and comparison

The source monitor tries two permitted HTTPS transports and then configured
official alternatives. It rejects redirects, common challenge pages and
non-document responses. All transfers have bounded size and time. An alternative
is tracked under its own URL. A retrieval timestamp is separate from the
optional upstream Last-Modified header and does not establish publication time.

Each report has a software gate and a separate coverage result. Source text
is treated as inert data. For selected topics, reports retain the presence of
configured terms and same-URL differences for triage, together with the
digest and retrieval metadata. Keyword or hash changes are review signals;
a technical claim still needs supporting text and independent confirmation.
This implementation does not retain complete third-party documents.

The December 10 follow-up exercised the same revised source configuration
in two consecutive manual cycles. The first reached all 25 sources,
including the six previously unreachable. The second reached 20. Its five
failures were Algorand, Ripple, Quantstamp, NEAR and Visa. These are bounded
cycle measurements rather than a continuous-availability claim.
See [follow-up coverage](evidence/competitive-coverage-followup.json).
