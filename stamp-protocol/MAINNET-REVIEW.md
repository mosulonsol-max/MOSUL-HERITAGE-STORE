# QSTAMP Mainnet release review

Reviewed 2026-12-10 against checkout baseline
`1ff2edf37f1edec0e46e22000a302d5b4456e7c1` plus the refund/fulfillment fix
in this revision. Status: blocked for a real-money release.

## Verified technical evidence

- Solana Devnet finalized a single transaction containing two SPL transfers.
  Recipient increase was 1.000000 QSTAMP and fee-account increase was
  0.005000 QSTAMP. The payer's token account decreased by their sum.
  A deliberately failing fee instruction left all three token balances
  unchanged. A SOL network fee may still apply to a failed transaction.
  See [atomic same-mint evidence](evidence/atomic-fee-devnet.json).
- Earlier Devnet evidence covers a separate-wallet payment, partial refund,
  and restored checkout state. Neither exercise includes a market swap,
  USDC conversion, bank payout, or payment by an independent customer.
- Found and fixed an order-state defect: requesting a full or partial refund
  did not block first delivery. The issuer now gets a review-required
  response. Retries can still retrieve an already-recorded delivery.
  This is a code review and regression test by the implementation team.
- The dashboard npm runtime audit reported no package advisories in scope.
  The separate legacy Devnet SDK audit still has advisories and this
  toolchain must not receive Mainnet signing material.

## Regulatory findings and decision record

- The Central Bank of Iraq describes restrictions on use of payment cards
  and electronic wallets for digital-currency speculation or trading.
  Iraq's electronic payment services regulation No. 2 of 2024 is also
  relevant to the proposed merchant service. The reviewed public texts
  do not establish approval for QSTAMP, its token offering, its conversion
  service, or a bank payout rail. Counsel must review those activities
  separately and identify the operating entity, merchant and customer
  jurisdictions, license scope and provider contracts.
- Have qualified counsel assess FATF-aligned national obligations including
  registration or licensing where applicable, AML and sanctions controls,
  the Travel Rule, and record retention. FATF guidance alone does not
  identify the jurisdiction-specific requirements for QSTAMP.
- Have a trademark reviewer search the relevant national registers and
  WIPO for QSTAMP and confusingly similar marks, including Quantstamp,
  in the intended service classes and markets. Similar names warrant
  review; no clearance conclusion is recorded.
- Do not accept bank payments or crypto-to-bank withdrawals for Iraq on
  assumptions about a foreign integration. Require a provider that
  confirms the operating entity, supported destinations, permitted uses,
  KYC, payment reversals, and dispute and refund procedures in writing.

Sources:

- [Central Bank of Iraq circular summary](https://cbi.iq/news/print_news/2226)
- [Iraq electronic payment services regulation No. 2 of 2024](https://cbi.iq/news/view/2577)
- [FATF Recommendation 15 implementation update](https://www.fatf-gafi.org/en/publications/Fatfrecommendations/targeted-updated-virtualassets-vasps-2026.html)
- [WIPO Global Brand Database](https://www.wipo.int/en/web/global-brand-database/index)

## Issuance preparation and remaining sign-offs

| Item | Status |
|---|---|
| Technical distribution specification | Proposed SPL Token, six decimals and 1,000,000 total units. Initial issue of 100,000 to the owner-authorized founder wallet and 900,000 to an approved production treasury. Revoke mint authority only against the reviewed exact transaction. No freeze authority in the proven test layout. |
| Production wallet register | Missing a verified treasury address, custody policy, fee payer, and explicit confirmation of recipients and permissions on Mainnet. Devnet issuance and keys are separate. |
| Mainnet execution proof | Missing approved and independently reviewed swap with slippage bounds, exact recipient credit, fee accounting and rollback proof. The same-mint Devnet proof closes only the atomic two-transfer check. |
| Production operations | Missing persistent production storage, restore and incident drills on that infrastructure, a licensed payout adapter if offered, and evidence of operation with independent customers. |
| Quantum evidence | Local simulated benchmark and advisory fallback only. Real QPU measurement and comparable classical benchmark are open. |
| Independent sign-off | Missing external security audit, jurisdiction-specific written advice, trademark clearance, and approved disclosures. |
| Mainnet transaction | No final transaction constructed, signed, or submitted. After the outstanding sign-offs, build and simulate the final transaction with public addresses, review all instructions, then obtain the owner's wallet signature. |

Issuance and opening a liquidity pool are separate actions. A starting price
target is neither a guaranteed price nor a source of liquidity.

### Name-search finding

Quantova publicly uses the exact name **Qstamp** for post-quantum integrity
software and claims trademark rights in its legal notice. That notice is
an ownership claim, not proof of registration or a determination about
the intended markets. The Canadian Intellectual Property Office register
also shows **QUANTSTAMP**, registration No. 1869572, for related blockchain
audit and security services. Send both findings to the trademark reviewer
before authorizing public token metadata, paid promotion, or an offering
under the name. Consider alternate branding only after the owner reviews
the clearance findings.

- [Quantova Qstamp legal notice](https://qstamp.org/legal)
- [Canadian trademark file 1869572](https://ised-isde.canada.ca/cipo/trademark-search/1869572)
