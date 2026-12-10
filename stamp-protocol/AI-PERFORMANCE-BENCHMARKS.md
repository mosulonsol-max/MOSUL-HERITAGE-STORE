# AI performance benchmarks

The existing advisory model tests bounded training, held-out group isolation,
candidate rejection and durable rollback. The historical Brier comparison
used synthetic examples. Current test status is captured in the lab result
and [risk tests](test/risk.test.mjs). Neither evidence supports real-world
fraud prevention or customer risk accuracy.

Use independent permissioned merchant data. Split by merchant and time,
freeze a calibration set, and assess class imbalance, label drift,
false releases, false declines, calibration, latency and cohort coverage.
Compare to a supervised classical baseline, maintain signed data
provenance and keep outcome prediction separate from authorization.
No AI pathway may issue assets, order a transfer, modify ownership rules
or handle production keys.
