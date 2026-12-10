# Merchant integration

The in-process JavaScript API opens the merchant-scoped journal and offers
create, quote, confirmDeposit, settle and inspect. Callers must authenticate
the merchant outside this interface. Gate delivery on a verified settled
record and persist idempotent order fulfillment in the merchant system.
A public authenticated API, remote SDK, checkout and signed notification
delivery remain open. No production request has been sent to HERITAGE.
