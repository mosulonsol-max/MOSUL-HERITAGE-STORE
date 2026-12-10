# Autonomous learning evidence

[AQIC's journal was reopened by two independent runs](evidence/aqic-journal-reopen.json).
Reports persist in SQLite; historical reports do not enter the runtime
decision function. The second pass adapts to current probe failures only.
The [rejected integration run](evidence/aqic-rejected-simulator-regression.json)
detected a missing simulator import during development, retried the failing
probe and rejected the run. A developer repaired the import and reran the gate.

Learning from historical incidents, evaluation on hidden problems, model
training, novel repairs and independently scheduled execution remain open.
