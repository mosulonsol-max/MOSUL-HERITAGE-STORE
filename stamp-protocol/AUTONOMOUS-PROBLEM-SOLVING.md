# QSTAMP Autonomous Problem-Solving Engine

The first executable workflow covers a sandbox issuance ledger. The monitor
runs the recovery exercise as an acceptance gate. Run it directly with
`node scripts/autonomous-recovery-check.mjs`.

The engine classifies the primary file, evaluates three zero-cost recovery
strategies and checks each candidate against independent trusted ledger and
full-history fingerprints. The preference order is healthy primary copy,
verified snapshot, then validated replay. Each strategy runs in a separate
temporary database. Rejected candidates and evaluated artifacts are removed.
The report identifies the first strategy satisfying the acceptance criteria.
The exercise generates its checkpoints from a separate reference ledger
before the incident and retains the values outside the simulated failed disk.
A caller must independently trust checkpoints and event provenance.

The compound stale-backup scenario uses a healthy-looking SQLite backup that
omits the latest issuance. Integrity checks alone accept its structure.
The trusted fingerprints reject it, and a separate event history reconstructs
the sandbox ledger. A second compound case modifies the history and all
strategies are rejected. See [executed evidence](evidence/autonomous-recovery.json).

The fixed baseline uses a snapshot-only strategy with the same acceptance
checks. This is a comparison within four controlled scenarios. The scenarios
are held by the exercise, and every recovery strategy is implemented beforehand.
The result establishes composition under combined faults, not autonomous code
synthesis or a benchmark against commercial providers.

This workflow covers local missing and corrupt SQLite files. Deployed
disk-loss testing, trusted checkpoint distribution, encrypted remote backup,
provider and settlement recovery, reconstruction of commercial records,
model retraining and proposal promotion have separate acceptance requirements.
Blockchain evidence may corroborate settlement, while order metadata and
fulfillment require their own trusted records. Recovery validation uses no
keys, funds, external network calls or production promotion.
