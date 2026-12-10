# DNS and checkout recovery evidence

On 2026-12-10, the scheduled environment reported Git DNS failure and Node
22.16.0. In a separate approved environment, direct Git fetched the pinned
commit ca083f2da67a502870de95a68a4878e776dc0a9f and its verified
stamp-protocol subtree 96379c218ca85c44bd1754ed2cdf632783862e41.
Node 24.22.3 installed the lockfile offline. The requested source-enabled
competitive command passed 143 tests. Relative to the committed baseline,
15 sources had the same fingerprint, five changed and five were unavailable.
A fingerprint change requires content review before drawing conclusions.

The recovery tool was separately exercised with the direct transport declined
for a controlled offline test. It checked out the pinned subtree from a local
Git object cache, recomputed the complete tree from 158 files, installed locked
dependencies offline and passed the lab gate. Unknown object IDs are rejected
before results are published. The GitHub connector also retrieved repository
metadata and the lockfile blob. Full checkout recovery via GitHub API alone
and repair of the scheduled environment's DNS and runtime remain open.

[Direct Git lab](evidence/pinned-checkout-direct-lab.json) ·
[Cache receipt](evidence/pinned-checkout-cache-recovery.json)

## AQIC transport selection

AQIC now invokes the recovery runner itself. The approved GitHub HTTPS path
reads commit and tree metadata via REST and materializes commit-pinned raw
files. Each blob is verified before placement. The runner reconstructs and
checks the complete subtree using a local validation index before installing
dependencies and evaluating the project. The HTTPS path does not use a local
repository or fetch via Git. Git is used locally to validate the reconstructed
tree. A truncated tree and a same-length modified blob are explicitly rejected
in regression tests. See [AQIC operations evidence](AUTONOMOUS-OPERATIONS-EVIDENCE.md).

## Pinned archives in AQIC

For unavailable Git transport with no usable local object cache, AQIC tries a
commit-pinned GitHub archive before the per-file API route. Archive downloads
have bounded retries and deadlines. The per-file route adjusts request width
based on measured batch latency, from two to eight parallel downloads.
Transport failure can select the next route. Malformed archives and mismatched
trees abort before running the restored code.

The archive reader decodes bounded gzip and TAR data, permits only regular
files and directories, and materializes only the requested project subtree.
It hashes Git blob and tree objects from archive bytes and checks the approved
tree pin without invoking Git for verification. The recovered lab can still
require Git for its own tests. Cold npm cache checks use the pinned lockfile
offline; the project currently has no third-party npm dependencies. This
does not prove offline installation of unavailable third-party packages.

[Executed archive recovery with an empty npm cache](evidence/aqic-pinned-archive.json)
