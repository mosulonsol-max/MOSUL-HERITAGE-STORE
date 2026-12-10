# Routing engine

Bounded discovery queries registered simulation providers and validates route
continuity, asset identities, expiry, minimum output, maximum input and fee
denomination. Amounts are decimal integer strings in asset base units.
Provider quotes offer whole routes and include fees in the input amount.
Classical selection minimizes input against the fixed merchant payout.
Advisory selection can break equivalent-cost ties. Global path synthesis,
depth, realized slippage and external quote attestation remain open.
