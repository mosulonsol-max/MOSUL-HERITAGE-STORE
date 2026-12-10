# Autonomous learning evidence

[AQIC's journal was reopened by two independent runs](evidence/aqic-journal-reopen.json).
Reports persist in SQLite; historical reports do not enter the runtime
decision function. The second pass adapts to current probe failures only.
The [rejected integration run](evidence/aqic-rejected-simulator-regression.json)
detected a missing simulator import during development, retried the failing
probe and rejected the run. A developer repaired the import and reran the gate.

Learning from historical incidents, evaluation on hidden problems, model
training, novel repairs and independently scheduled execution remain open.

## Bounded arithmetic repair

The arithmetic lab supplies failing examples and keeps separate assertions
in a verifier process. AQIC enumerates a bounded affine grammar, ranks a
shortlist through the exact and QAOA-simulation planner, writes each candidate
to a disposable module, and restores the original after rejection. Only
boolean validation outcomes are returned to the search.

The first controlled defect takes three attempts. On a separate defective
module and separate holdout inputs, the saved coefficient preference cuts
attempts from three to one. The exchange of experience uses a controlled lab
file. It is neither general model training nor a claim of hidden real-world
bug repair. A formula outside the grammar restores the original. The
[execution evidence](evidence/aqic-arithmetic-repair.json) records emitted
source and SHA-256 digests. Both probes now run in the competitive lab gate.
