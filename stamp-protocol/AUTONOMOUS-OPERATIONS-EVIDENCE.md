# Autonomous operations evidence

The [pinned recovery runner](scripts/recover-lab-checkout.mjs) verifies the
restored subtree before dependency installation or code execution. It isolates
the checkout, records the selected transport and runs the competitive lab
with live sources enabled. See [DNS recovery evidence](DNS-RECOVERY-EVIDENCE.md)
for the execution and the remaining scheduled-environment dependency.
