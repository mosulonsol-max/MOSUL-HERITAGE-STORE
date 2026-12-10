# Autonomous operations evidence

The [pinned recovery runner](scripts/recover-lab-checkout.mjs) verifies the
restored subtree before dependency installation or code execution. It isolates
the checkout, records the selected transport and runs the competitive lab
with live sources enabled. See [DNS recovery evidence](DNS-RECOVERY-EVIDENCE.md)
for the execution and the remaining scheduled-environment dependency.

## AQIC recovery entry point

Run `node scripts/aqic.mjs --recover COMMIT SUBTREE --output /tmp/qstamp-hourly.json`
from a verified bootstrap. AQIC checks the active runtime before opening the
checkout. An operator-configured absolute `--node=/path/to/node24` permits
an approved local fallback when the current runtime is incompatible. AQIC
checks that binary's version before executing the recovery tool.

The [recorded run](evidence/aqic-operational-recovery.json) used the AQIC
entry point with direct Git deliberately excluded. It verified 167 cached
files and ran the source-enabled acceptance gate for the pinned checkout.
The invocation was manual. Recurring unattended runs and moving work
automatically across hosts remain unverified.

AQIC checks approved runtime candidates in `QSTAMP_APPROVED_NODE24_PATHS`
when its runtime is incompatible, allowing the executable to be chosen
without a per-run flag. The test injects an incompatible version observation
and confirms that execution reaches the recovery CLI through an approved Node 24
binary. This does not provision a runtime on a different host.
