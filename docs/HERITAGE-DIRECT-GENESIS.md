# Genesis direct-buy staging

The seller approved 100.00 USD as the fixed reference price for
MOSUL-GENESIS-000001 on 2026-12-08. No auction and no shipping. Only one invoice
can reserve the edition; an expired reservation stays on hold until a trustworthy
chain watcher and the operator reconcile it. Deliberately no auto-relisting,
public route, production credentials or service entry point in this branch.

The staged order state persists the exact quote, price, release-terms hash,
private package digest and 32-byte invoice marker; it hands off to the strict
native receipt verifier. Reservation, sale event and confirmed receipt are
checked against one durable database. Download stays locked until that event,
and returns the exact same validated package used at issue. The deployment
must still inject the real package loader and readiness function, authenticated
buyer identity and trusted RPC/first-seen watcher. These tests use fixtures;
do not infer a live payment succeeded.
