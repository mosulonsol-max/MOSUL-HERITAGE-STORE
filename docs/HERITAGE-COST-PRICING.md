# Heritage: full-cost × 3 pricing

For each work, use the actual documented costs attributable to that piece:
design/concept time; generation/compute; editing and quality checks;
research/licences; packaging and delivery; and its share of store overhead.
Record costs in USD. For any amount paid in another currency, retain the
original amount and conversion basis with your private supporting record.
Use reviewed labour rates and actual time, and note hosting or shared expenses
allocated by an explicit, consistent basis instead of adding the full bill to
every item. An already allocated cost must not be added again as a direct cost.

Run `python sale-service/product_costing.py private-cost-record.json`.
The tool expects the product ID and six named category arrays (from
`product_costing.CATEGORIES`). Each line requires a unique id, a basis, an
internal evidence reference, and explicit review. See the automated tests
for placeholder examples, never actual merchandise values. Unknown costs do
not count as zero. Where a category has no cost, record a documented zero.
Round total USD cost to cents once; a positive, complete cost is multiplied
by three. This makes a proposed price, not an automatically live listing. The
eventual checkout converts the fixed USD asking price to the selected coin.
Market comparable prices are a distinct, optional reference.

The existing USD 100.00 approval for Genesis 000001 is preserved. If actual cost
produces a different result, show it for review instead of silently repricing.
Do not put real labour rates, invoices or evidence references in the public
repo or serve them from the storefront. No real per-piece cost ledgers are
currently included. This calculation does not turn on purchasing.
