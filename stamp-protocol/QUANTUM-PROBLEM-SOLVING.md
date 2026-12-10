# Quantum problem solving

AQIC models check selection with one binary variable per check. It constrains
cardinality and budget, maximizes declared priority and subtracts pairwise
overlap. An observed failure increases a check's priority. The current cost
and utility weights are ordinal engineering inputs, not monetary costs or
calibrated risk. The common enumerator feeds exact search and the one-layer
QAOA circuit simulator. The squared excess-budget penalty is a diagonal
objective evaluated over basis states. This implementation does not require a
gate-level QUBO compilation.

The exact feasible solution drives execution for these small models. The
simulated comparison records the most likely feasible solution, optimal
probability mass and timing, with a ceiling of eight variables and 512
parameter pairs. Both methods run on a classical CPU. The comparison excludes
QPU access, network overhead and production remediation.
