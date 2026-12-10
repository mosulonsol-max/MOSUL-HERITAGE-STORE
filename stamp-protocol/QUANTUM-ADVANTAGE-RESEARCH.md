# Quantum advantage research

Baseline 35cb21727ace81465e73e8a547887a067ef38504, 2026-12-10.
`node scripts/quantum-benchmark.mjs --verify` reproduces three small
classical state-vector fixtures against exact enumeration. They are
synthetic objectives. No physical quantum processor run, latency advantage,
operational advantage, or chain-level protection is established.

For a hardware run, freeze quote snapshots and valid constraints, compare
against exact enumeration and a tuned classical baseline on identical
instances, then measure variance, invalid samples, solution quality,
all-in latency and provider cost. Count queue and classical optimizer time.
Ship only the validated classical route whenever advice misses the budget,
costs more, is stale, or conflicts with an invoice.

Application ML-KEM, ML-DSA and SLH-DSA tests cover selected
[NIST FIPS 203](https://csrc.nist.gov/pubs/fips/203/final),
[FIPS 204](https://csrc.nist.gov/pubs/fips/204/final) and
[FIPS 205](https://csrc.nist.gov/pubs/fips/205/final) vectors. The hybrid
runtime is partially experimental. Production key migration, HNDL
classification, distribution compatibility and independent side-channel
assessment remain open.

AQIC now reuses the portfolio circuit simulator for bounded diagnostic
allocation. The [recorded comparison](AUTONOMY-BENCHMARKS.json) preserves
both candidate utilities and timings. The exact baseline drives execution.
