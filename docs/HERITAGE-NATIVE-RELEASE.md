# Direct crypto checkout release gates (not live)

The lab quote and receipt checks are not the production checkout. Keep production
payments off until the gates below pass. Never put the approved receiving
addresses in source or public HTML; inject them per network from approved
deployment configuration and show only the selected destination on issued invoices.

## Receipt connector

The server must persist the invoice, asset reservation, authenticated buyer,
recipient, exact native amount, expiry, and unique random 32-byte marker.
Obtain transaction status using trusted, server-configured read-only RPCs with
verified chain identities. The chain watcher records first-seen from its own
clock, tied to this exact transaction and invoice; a browser timestamp or a
transaction hash pasted after the deadline does not substitute for it.
Consume the canonical receipt key and transfer the reserved asset atomically.
Wrong-chain, wrong-amount, late and unmatched payments require manual review
without automatic delivery. No automatic refunds or balance conversion.

The staged receipt format uses a Solana Memo instruction, Ethereum transaction
data, and a standard Bitcoin OP_RETURN. The receiving wallets need no private
keys on the server. This payment format must still be tested with actual buyer
wallets: in particular a standard BTC send screen may not support the tag. If the
chosen buyer wallet does not, use fresh merchant-controlled receive addresses
derived from an approved watch-only descriptor per invoice and implement the
equivalent verifier before enabling BTC. The single approved fixed BTC address
is not a suitable substitute for a per-invoice attribution scheme by amount alone.

## Production review

1. Confirm applicable seller/settlement requirements and payment/refund support.
2. Review and sign terms that match the actual native currencies, invoice expiry,
   transfer matching, buyer license, delivery and refund process. The existing
   MOSUL-only draft and the Genesis wallet-control proof do not approve this.
3. Install the exact private packaged artwork, document support disclosures and
   opening/closing times, and verify readiness against the deployed service.
4. Separately test wallet-generated payments, finalized receipt, duplicate and
   concurrent claims, download and ownership update in public test environments;
   do not send actual funds or publish payment destinations before release.

The verifier unit tests use fabricated node responses. They demonstrate program
checks, not node integration or public wallet compatibility.

The staged HTTPS node transport allows read operations only, refuses redirects,
preserves Bitcoin decimal precision and checks response IDs. Set a trusted
per-network operator endpoint and verify chain identity before routing orders.
There is no automatic selection of a public RPC, no node credentials in the
repository, and no transaction-signing or sending operation. BTC needs a
node that can resolve confirmed historical transactions (such as a properly
configured txindex) as well as current pending transfers.
