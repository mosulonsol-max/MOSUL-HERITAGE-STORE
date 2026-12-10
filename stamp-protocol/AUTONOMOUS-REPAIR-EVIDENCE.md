# Autonomous repair evidence

AQIC now executes UPSE regressions as a diagnostic probe. Prior bounded
arithmetic synthesis is documented in [learning evidence](AUTONOMOUS-LEARNING-EVIDENCE.md).
The UPSE implementation was developed directly. AQIC has no verified
ability yet to autonomously modify and promote a settlement adapter repair.

## Real optimizer module — controlled fault injection

[AQIC's optimizer repair probe](scripts/aqic-unit-repair-check.mjs) copies the
production-code optimization module to a temporary workspace. The harness
injects two arithmetic defects separately. An independent contract test
checks selection, pairwise utility, budget feasibility, energy and valid
probabilities in a separate read-only process. The candidate search receives
only the disposable file and pass/fail outcome, without the injected location
or the canonical reference. It evaluates a bounded set of single-operator
edits in source order.

The observed repair selected the seventh candidate for utility and the ninth
for budget. Both outputs matched the original module SHA-256 exactly. A defect
outside that grammar rejected 23 candidates and preserved the injected file.
The gate rejects a bad verifier baseline. The harness leaves the checked-in
module and verifier unchanged. [Observed report](evidence/aqic-optimizer-unit-repair.json)

The experiment verifies bounded program repair of a real project module with
controlled faults. It does not establish general patch synthesis, a worktree
write policy for arbitrary candidate modules, repair of a diagnosed production
incident or an unattended deployment.
