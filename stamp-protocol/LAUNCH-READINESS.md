# QSTAMP launch readiness

## First service

A merchant opens an invoice in the Devnet API. The invoice binds one payer
address, a configured merchant token account, the pinned Devnet QSTAMP mint,
an integer amount and a random memo. The payer signs a transfer from a
separate wallet. The merchant submits the signature and receives a settled
receipt only after the finalized transfer and destination balance change
match. The API never takes custody of a user's keys or credits the sandbox
ledger. Settlement snapshots are retained in SQLite when a durable path is
configured. The free hosted dashboard uses ephemeral storage.

An invoice expires for payments whose chain timestamp falls beyond its
window. An already finalized in-window payment can be reconciled after
expiry. A duplicate submission for the same invoice returns the original
settlement. One transaction signature cannot settle a second invoice.
Operators must provision the recipient's token account before accepting
payments. Test invoices carry Devnet units and cannot accept Mainnet funds.

## Product demand pilot

Recruit merchants who issue digital invoices and start with Devnet only.
For each pilot report distinct merchants, invoiced and settled counts,
unmatched and duplicate cases, manual reconciliation time, support effort,
repeat use, and willingness to pay at a disclosed proposed fee. Keep synthetic
and team-controlled tests out of customer counts. Obtain participant
authorization before retaining quotes or sharing data.

Proposed QSTAMP utility to validate: optional service credits for invoice
verification on the QSTAMP service. Price the underlying merchant service
independently of speculative token valuation. Compare this proposed utility
against a plain service fee and record participant feedback. Do not activate
fees or promise token rights before approval and legal review. Customer
demand remains unproven until actual pilot evidence exists.

## Mainnet release decision

| Gate | Required evidence | Owner required |
|---|---|---|
| Production service | Verified external-wallet invoice journey, supported assets and merchant terms, monitored persistent store, restore drill, and reconciliation handling | Engineering and operators |
| Product demand | Recorded independent merchant usage, repeat use and fee feedback | Pilot merchants |
| Independent security review | Reviewed payment verification, signing, administration, incident controls, operations and dependencies; findings closed or explicitly accepted | Independent reviewer |
| Legal and trademark | Jurisdiction-specific review of token and service, communications, and QSTAMP naming | Qualified counsel |
| Issuance | Approved recipient register, 10% founder assignment, treasury custody and allocation, exact supply, fee signer and authority removal, public disclosures | Project owner |
| Liquidity | Approved venue, actual funding and liquidity ownership/withdrawal policy, verified disclosures | Project owner and operations |
| Go-live | Named final approver, signed release record and staged rollback for the application | Project owner |

The Devnet mint, trial transfers, and local tests do not unlock Mainnet
issuance. Keep Mainnet keys outside application hosting and the Devnet
toolchain. A target starting price is separate from service revenue and market
price. Publication and investment terms require a separate approved release.

## Competitive lab gate

See [master acceptance](MASTER-ACCEPTANCE-MATRIX.md) and the
[lab snapshot](COMPETITIVE-BENCHMARKS.json). A passing local gate authorizes
acceptance of its measured regression scope only. Current results do not
establish leadership, real-merchant demand, independent audit, hardware
quantum advantage, legal approval or Mainnet readiness.

UPSE is enabled only as a simulation module with injectable verification
adapters and a local merchant interface. Financial launch gates remain open.
