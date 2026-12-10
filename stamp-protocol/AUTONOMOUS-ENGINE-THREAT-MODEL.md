# AQIC threat model

The optimization output indexes a fixed local probe list. Probe output never
becomes executable code. Child processes receive a minimal environment,
timeouts and bounded output buffers. There is no automatic code patch,
deployment, signing, treasury or permission path through the optimizer.

The CLI operator supplies a trusted audit database path. The SQLite journal
records evaluations and has no tamper-evidence guarantee. Do not use it as
an authorization source or accept an untrusted database. Tests and policies
must retain independent control before any future promotion workflow.
